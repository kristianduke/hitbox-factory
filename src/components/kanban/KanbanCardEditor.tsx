import { useId, useRef, useState } from 'react'
import type { KeyboardEvent, ReactNode } from 'react'
import { Trash2 } from 'lucide-react'
import { cx } from '../../lib/cx'
import { Avatar } from '../ui/Avatar'
import { Button } from '../ui/Button'
import { Dialog } from '../ui/Dialog'
import { MarkdownField } from '../ui/MarkdownField'
import { Overlay } from '../ui/Overlay'
import { SelectField } from '../ui/SelectField'
import { TabPanel, Tabs } from '../ui/Tabs'
import { TagInput } from '../ui/TagInput'
import type { Tag } from '../ui/TagInput'

/** Everything the editor edits. Map your own item type to and from this. */
export interface KanbanCardDraft {
  title: string
  description: string
  /** The card's column; changing it moves the card. */
  columnId: string
  /** A `KanbanPerson.id`, or null for unassigned. */
  assigneeId: string | null
  tags: Tag[]
}

export interface KanbanPerson {
  id: string
  name: string
  avatarUrl?: string | null
}

/** What a slot function gets: the live draft, and a way to change it. */
export interface KanbanEditorContext<D extends KanbanCardDraft> {
  draft: D
  /** Merge into the draft. Changes count as unsaved and go out with Save, like the built-in fields. */
  update: (patch: Partial<D>) => void
}

/**
 * Content for one of the editor's areas. Plain elements for display-only
 * content (activity, links); a function for anything that edits, whatever it
 * writes with `update` joins the draft, so dirty-checking, discard and Save
 * all cover it with no extra wiring.
 */
export type KanbanEditorSlot<D extends KanbanCardDraft> =
  ReactNode | ((ctx: KanbanEditorContext<D>) => ReactNode)

/** A tab beside the card's own, for what isn't the card itself (its runs, say). */
export interface KanbanEditorTab<D extends KanbanCardDraft> {
  id: string
  label: string
  count?: number
  content: KanbanEditorSlot<D>
}

export interface KanbanCardEditorProps<D extends KanbanCardDraft = KanbanCardDraft> {
  open: boolean
  /** Called once the editor should go away, after a save, a delete, or a (confirmed) discard. */
  onClose: () => void
  /**
   * The values to start from. For a new card, the defaults (empty title, the
   * column it was added to). Extend `KanbanCardDraft` with your own fields and
   * they ride along: edited through `update`, returned by `onSave`.
   */
  card: D | null
  onSave: (draft: D) => void
  /** Omit to hide Delete (it's always hidden for a new card). */
  onDelete?: () => void
  /** Creating rather than editing: "Create" instead of "Save", title focused, no Delete. */
  isNew?: boolean
  /** Shown above the title, e.g. `HB-104`. */
  code?: string
  /** `accent` (a column's colour) is shown as a dot in the Status list. */
  columns: { id: string; title: string; accent?: string }[]
  people?: KanbanPerson[]
  tagSuggestions?: Tag[]
  /** Which built-in side-column fields to show. All on by default. */
  fields?: { status?: boolean; assignee?: boolean; tags?: boolean }
  /**
   * The main text field's label, placeholder, and what it says when empty.
   * "Description" by default. It shows as markdown with an Edit button, or as
   * a text box from the start on a new card.
   */
  descriptionLabel?: string
  descriptionPlaceholder?: string
  descriptionEmpty?: string
  /**
   * Extra footer buttons, left of Cancel (status actions, say). As a function
   * it gets the editor's state, so an action can save pending edits first
   * (`save()` returns false if the draft didn't validate), or take the draft
   * somewhere else.
   */
  footerActions?: ReactNode | ((ctx: { draft: D; dirty: boolean; save: () => boolean }) => ReactNode)
  /**
   * Extra body content, stacked under the description with even spacing.
   * `OverlaySection` gives each block a heading and an actions slot.
   */
  children?: KanbanEditorSlot<D>
  /** Body content above the description, for whatever matters most right now. */
  before?: KanbanEditorSlot<D>
  /** Extra side-column content, under Tags. `SelectField`, `OverlayField` and friends fit. */
  aside?: KanbanEditorSlot<D>
  /**
   * More tabs. With any, a tab bar shows in the header: the description,
   * `before` and `children` make up the first tab (`cardTabLabel`, "Card" by
   * default, id `card`), these the rest. The side column and footer stay on
   * every tab.
   */
  tabs?: KanbanEditorTab<D>[]
  cardTabLabel?: string
  /** The selected tab's id, to control it. Starts on `card` otherwise. */
  tab?: string
  onTabChange?: (id: string) => void
}

/**
 * Where a card is edited: an `Overlay` with the title in the header, the
 * description in the body and the metadata in the side column.
 *
 * Edits are a draft until saved. Leaving with unsaved changes (Escape, the
 * scrim, ✕, Cancel) asks first; leaving with none just closes. Ctrl/⌘+Enter
 * saves from anywhere in the editor, and so does Enter in the title.
 */
export function KanbanCardEditor<D extends KanbanCardDraft = KanbanCardDraft>(
  props: KanbanCardEditorProps<D>,
) {
  if (!props.open || !props.card) return null
  // Keyed, so reopening (or switching card) starts from a fresh draft.
  return <Editor<D> key={props.code ?? 'new'} {...props} card={props.card} />
}

function Editor<D extends KanbanCardDraft>({
  onClose,
  card,
  onSave,
  onDelete,
  isNew = false,
  code,
  columns,
  people = [],
  tagSuggestions = [],
  fields = {},
  descriptionLabel = 'Description',
  descriptionPlaceholder = "What needs doing, and how will we know it's done?",
  descriptionEmpty = 'No description',
  footerActions,
  children,
  before,
  aside: asideSlot,
  tabs = [],
  cardTabLabel = 'Card',
  tab: tabProp,
  onTabChange,
}: KanbanCardEditorProps<D> & { card: D }) {
  const [draft, setDraft] = useState<D>(card)
  // The card as the draft last knew it. When the card changes underneath the
  // editor (a save landing, an agent moving it, a refetch catching up), an
  // untouched draft follows it; a draft with edits keeps them.
  const [base, setBase] = useState<D>(card)
  const [titleError, setTitleError] = useState<string | null>(null)
  const [confirm, setConfirm] = useState<'discard' | 'delete' | null>(null)
  const titleRef = useRef<HTMLInputElement>(null)
  const tabsId = useId()
  const [ownTab, setOwnTab] = useState('card')
  const tab = tabProp ?? ownTab
  function pickTab(id: string) {
    setOwnTab(id)
    onTabChange?.(id)
  }

  const cardJson = JSON.stringify(card)
  if (cardJson !== JSON.stringify(base)) {
    if (JSON.stringify(draft) === JSON.stringify(base)) setDraft(card)
    setBase(card)
  }
  const dirty = JSON.stringify(draft) !== cardJson

  function set<K extends keyof D>(key: K, value: D[K]) {
    setDraft((d) => ({ ...d, [key]: value }))
  }

  const ctx: KanbanEditorContext<D> = {
    draft,
    update: (patch) => setDraft((d) => ({ ...d, ...patch })),
  }
  const fill = (slot: KanbanEditorSlot<D>) => (typeof slot === 'function' ? slot(ctx) : slot)

  /** Validate and hand the draft to `onSave`. False if it didn't validate. */
  function commit(): boolean {
    const title = draft.title.trim()
    if (!title) {
      setTitleError('A card needs a title.')
      titleRef.current?.focus()
      return false
    }
    onSave({ ...draft, title, description: draft.description.trim() })
    return true
  }

  function save() {
    if (commit()) onClose()
  }

  function requestClose() {
    if (dirty) setConfirm('discard')
    else onClose()
  }

  function hotkeys(e: KeyboardEvent) {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
      e.preventDefault()
      save()
    }
  }

  const cardBody = (
    <>
      {before !== undefined && fill(before)}
      <MarkdownField
        label={descriptionLabel}
        value={draft.description}
        onChange={(v) => set('description', v)}
        placeholder={descriptionPlaceholder}
        empty={descriptionEmpty}
        editing={isNew}
        rows={children === undefined ? 10 : 5}
      />
      {children !== undefined && fill(children)}
    </>
  )

  const mac = typeof navigator !== 'undefined' && /mac/i.test(navigator.platform)

  return (
    <>
      <Overlay
        open
        onClose={requestClose}
        size="lg"
        label={isNew ? 'New card' : `Edit ${card.title || 'card'}`}
        eyebrow={code ?? (isNew ? 'New card' : undefined)}
        tabs={
          tabs.length > 0 && (
            <Tabs
              id={tabsId}
              label="Card views"
              items={[{ id: 'card', label: cardTabLabel }, ...tabs.map(({ id, label, count }) => ({ id, label, count }))]}
              value={tab}
              onChange={pickTab}
            />
          )
        }
        title={
          <div onKeyDown={hotkeys}>
            <input
              ref={titleRef}
              aria-label="Title"
              aria-invalid={titleError ? true : undefined}
              aria-describedby={titleError ? 'card-title-error' : undefined}
              autoFocus={isNew}
              value={draft.title}
              placeholder="Card title"
              onChange={(e) => {
                set('title', e.target.value)
                if (titleError) setTitleError(null)
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.ctrlKey && !e.metaKey) {
                  e.preventDefault()
                  save()
                }
              }}
              // Reads as a heading until you're on it, then shows it's a field.
              className={cx(
                '-mx-2 w-[calc(100%+1rem)] min-w-0 border bg-transparent px-2 py-1 font-display text-xl font-light text-fg outline-none transition placeholder:text-fg-dim',
                titleError
                  ? 'border-danger-line'
                  : 'border-transparent hover:border-line focus:border-accent-line focus:bg-fill',
              )}
            />
            {titleError && (
              <p id="card-title-error" className="mt-1 text-xs text-danger">
                {titleError}
              </p>
            )}
          </div>
        }
        aside={
          // `contents`: the wrapper is only here to catch Ctrl+Enter; it mustn't
          // become a box, or it would break the aside's even spacing.
          <div className="contents" onKeyDown={hotkeys}>
            {fields.status !== false && (
              <SelectField
                label="Status"
                value={draft.columnId}
                onChange={(v) => set('columnId', v)}
                options={columns.map((c) => ({
                  value: c.id,
                  label: c.title,
                  leading: (
                    <span
                      aria-hidden="true"
                      className="h-2 w-2 rounded-full bg-fg-faint"
                      style={c.accent ? { background: c.accent } : undefined}
                    />
                  ),
                }))}
              />
            )}
            {fields.assignee !== false && (
              <SelectField
                label="Assignee"
                value={draft.assigneeId ?? ''}
                onChange={(v) => set('assigneeId', v || null)}
                options={[
                  { value: '', label: 'Unassigned' },
                  ...people.map((p) => ({
                    value: p.id,
                    label: p.name,
                    leading: <Avatar name={p.name} src={p.avatarUrl} size="xs" />,
                  })),
                ]}
              />
            )}
            {asideSlot !== undefined && fill(asideSlot)}
            {fields.tags !== false && (
              <TagInput
                label="Tags"
                value={draft.tags}
                onChange={(tags) => set('tags', tags)}
                suggestions={tagSuggestions}
              />
            )}
          </div>
        }
        footer={
          <>
            {!isNew && onDelete && (
              <Button
                variant="danger"
                icon={Trash2}
                onClick={() => setConfirm('delete')}
                className="mr-auto"
              >
                Delete
              </Button>
            )}
            <span className="hidden self-center text-[11px] text-fg-faint sm:inline">
              <kbd className="font-mono">{mac ? '⌘' : 'Ctrl'} ↵</kbd> to save
            </span>
            {typeof footerActions === 'function' ? footerActions({ draft, dirty, save: commit }) : footerActions}
            <Button variant="ghost" onClick={requestClose}>
              Cancel
            </Button>
            <Button variant="primary" onClick={save} disabled={!isNew && !dirty}>
              {isNew ? 'Create' : 'Save'}
            </Button>
          </>
        }
      >
        <div className="contents" onKeyDown={hotkeys}>
          {tabs.length === 0 ? (
            cardBody
          ) : (
            <>
              <TabPanel tabs={tabsId} id="card" selected={tab === 'card'} className="flex flex-col gap-6">
                {cardBody}
              </TabPanel>
              {tabs.map((t) => (
                <TabPanel key={t.id} tabs={tabsId} id={t.id} selected={tab === t.id} className="flex flex-col gap-6">
                  {fill(t.content)}
                </TabPanel>
              ))}
            </>
          )}
        </div>
      </Overlay>

      <Dialog
        open={confirm === 'discard'}
        onClose={() => setConfirm(null)}
        title="Discard changes?"
        description="Your edits to this card haven't been saved."
        footer={
          <>
            <Button variant="ghost" onClick={() => setConfirm(null)}>
              Keep editing
            </Button>
            <Button variant="danger" onClick={onClose}>
              Discard
            </Button>
          </>
        }
      />

      <Dialog
        open={confirm === 'delete'}
        onClose={() => setConfirm(null)}
        title="Delete card?"
        description="This cannot be undone."
        footer={
          <>
            <Button variant="ghost" onClick={() => setConfirm(null)}>
              Cancel
            </Button>
            <Button
              variant="danger"
              icon={Trash2}
              onClick={() => {
                onDelete?.()
                onClose()
              }}
            >
              Delete
            </Button>
          </>
        }
      />
    </>
  )
}
