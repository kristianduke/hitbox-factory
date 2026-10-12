import { useRef, useState } from 'react'
import { ListChecks, Sparkles, X } from 'lucide-react'
import { errorMessage } from '../api/client'
import { useCancelCardDraft, useCreateCards, useDraftCards } from '../api/queries'
import type { Card, CardDrafts, DraftCard, NewCard } from '../bindings'
import { Badge } from '../components/ui/Badge'
import { Button } from '../components/ui/Button'
import { Overlay, OverlaySection } from '../components/ui/Overlay'
import { TextAreaField } from '../components/ui/TextAreaField'
import { kindOf, modelLabel, placeLabel, priorityOf } from '../domain'
import { cx } from '../lib/cx'

/**
 * Generate: describe a card in a sentence or two and an agent writes it
 * out. When it thinks the request is really several pieces of work, it offers
 * a split; you pick one card or the split (or neither).
 */
export function GenerateDialog({
  projectId,
  open,
  checkpointId,
  request = '',
  onClose,
  onCreated,
}: {
  projectId: string
  open: boolean
  /** New cards go in this checkpoint. */
  checkpointId: string | null
  /** The request box's starting text. */
  request?: string
  onClose: () => void
  onCreated: (cards: Card[]) => void
}) {
  if (!open) return null
  return (
    <Maker projectId={projectId} checkpointId={checkpointId} initialRequest={request} onClose={onClose} onCreated={onCreated} />
  )
}

function Maker({
  projectId,
  checkpointId,
  initialRequest,
  onClose,
  onCreated,
}: {
  projectId: string
  checkpointId: string | null
  initialRequest: string
  onClose: () => void
  onCreated: (cards: Card[]) => void
}) {
  const draft = useDraftCards(projectId)
  const cancel = useCancelCardDraft()
  const create = useCreateCards(projectId)
  const [request, setRequest] = useState(initialRequest)
  // A split to choose from; one card needs no choosing.
  const [offer, setOffer] = useState<CardDrafts | null>(null)
  const requestId = useRef<string | null>(null)

  function save(drafts: DraftCard[]) {
    create.mutate(
      drafts.map((d) => ({ input: toNewCard(d, checkpointId), after: d.dependsOnSplit })),
      { onSuccess: onCreated },
    )
  }

  /** Drop one suggested dependency from a draft before it's created. */
  function edit(where: 'card' | number, change: (d: DraftCard) => DraftCard) {
    setOffer((o) =>
      o && {
        ...o,
        card: where === 'card' ? change(o.card) : o.card,
        split: o.split.map((d, i) => (i === where ? change(d) : d)),
      },
    )
  }

  function write() {
    if (!request.trim() || draft.isPending) return
    const id = crypto.randomUUID()
    requestId.current = id
    draft.mutate(
      { request, checkpointId, requestId: id },
      {
        onSuccess: (drafts) => {
          // Closed (and cancelled) while it was writing.
          if (requestId.current !== id) return
          if (drafts.split.length > 0) setOffer(drafts)
          else save([drafts.card])
        },
      },
    )
  }

  function close() {
    if (draft.isPending && requestId.current) cancel.mutate(requestId.current)
    requestId.current = null
    onClose()
  }

  const busy = draft.isPending || create.isPending
  const error = create.isError ? create.error : draft.isError ? draft.error : null

  return (
    <Overlay
      open
      onClose={close}
      title="Generate"
      size="sm"
      dismissible={!create.isPending}
      footer={
        <>
          <Button variant="ghost" onClick={close} disabled={create.isPending}>
            Cancel
          </Button>
          {offer ? (
            <>
              <Button loading={create.isPending && create.variables?.length === 1} disabled={create.isPending} onClick={() => save([offer.card])}>
                One card
              </Button>
              <Button
                variant="primary"
                icon={ListChecks}
                loading={create.isPending && (create.variables?.length ?? 0) > 1}
                disabled={create.isPending}
                onClick={() => save(offer.split)}
              >
                Split into {offer.split.length}
              </Button>
            </>
          ) : (
            <Button variant="primary" icon={Sparkles} loading={busy} disabled={!request.trim()} onClick={write}>
              {draft.isPending ? 'Writing…' : 'Write card'}
            </Button>
          )}
        </>
      }
    >
      {offer ? (
        <>
          {/* The split is what the agent suggests, so it leads; one card is the fallback. */}
          <p className="text-sm text-fg-secondary">{offer.splitReason ?? 'This looks like several pieces of work.'}</p>
          <OverlaySection title={`Split into ${offer.split.length}`}>
            <ol className="flex flex-col gap-2">
              {offer.split.map((d, i) => (
                <li key={i}>
                  <DraftRow
                    draft={d}
                    index={i + 1}
                    onRemoveCard={(id) => edit(i, (c) => ({ ...c, dependsOn: c.dependsOn.filter((x) => x.id !== id) }))}
                    onRemoveSibling={(n) => edit(i, (c) => ({ ...c, dependsOnSplit: c.dependsOnSplit.filter((x) => x !== n) }))}
                  />
                </li>
              ))}
            </ol>
          </OverlaySection>
          <OverlaySection title="Or one card">
            <DraftRow
              draft={offer.card}
              onRemoveCard={(id) => edit('card', (c) => ({ ...c, dependsOn: c.dependsOn.filter((x) => x.id !== id) }))}
            />
          </OverlaySection>
        </>
      ) : (
        <TextAreaField
          label="What should the card do?"
          value={request}
          onChange={setRequest}
          rows={4}
          autoFocus
          disabled={draft.isPending}
          placeholder="Pause the game on Escape, with Resume, Settings and Quit."
          hint={draft.isPending ? 'Reading the project and writing the card.' : 'Ctrl+Enter to write it.'}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
              e.preventDefault()
              write()
            }
          }}
        />
      )}
      {error && (
        <p role="alert" className="border border-danger-line bg-danger-fill px-3 py-2 text-xs text-danger">
          {errorMessage(error)}
        </p>
      )}
    </Overlay>
  )
}

/** A drafted card at a glance: kind, title, the start of its prompt. */
function DraftRow({
  draft,
  index,
  onRemoveCard,
  onRemoveSibling,
}: {
  draft: DraftCard
  index?: number
  onRemoveCard: (id: string) => void
  onRemoveSibling?: (position: number) => void
}) {
  const kind = kindOf(draft.kind)
  const priority = priorityOf(draft.priority)
  const firstLine = draft.prompt.split('\n').find((l) => l.trim())
  return (
    <div className="flex gap-3 border border-line bg-raised/40 px-3 py-2.5">
      {index !== undefined && (
        <span className="w-4 shrink-0 font-mono text-[11px] leading-5 text-fg-faint">
          {String(index).padStart(2, '0')}
        </span>
      )}
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <div className="flex items-start justify-between gap-3">
          <p className="min-w-0 text-sm leading-5 text-fg">{draft.title}</p>
          <Badge tone={kind.tone} className="mt-px shrink-0">
            {kind.label}
          </Badge>
        </div>
        {firstLine && <p className="line-clamp-2 text-xs text-fg-muted">{firstLine}</p>}
        <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-fg-faint">
          <span className={cx('flex items-center gap-0.5', priority.colour)}>
            <priority.icon size={11} strokeWidth={2} aria-hidden="true" />
            {priority.label}
          </span>
          {draft.model && <span className="font-mono">{modelLabel(draft.model)}</span>}
          {draft.useWorktree !== null && <span>{placeLabel(draft.useWorktree)}</span>}
          {draft.acceptance.length > 0 && (
            <span>
              {draft.acceptance.length} criteri{draft.acceptance.length === 1 ? 'on' : 'a'}
            </span>
          )}
        </p>
        {(draft.dependsOn.length > 0 || draft.dependsOnSplit.length > 0) && (
          <ul aria-label="Waits on" className="flex flex-wrap items-center gap-1.5 text-[11px] text-fg-muted">
            {draft.dependsOn.map((d) => (
              <Waits key={d.id} label={d.code} onRemove={() => onRemoveCard(d.id)} mono />
            ))}
            {onRemoveSibling &&
              draft.dependsOnSplit.map((n) => (
                <Waits key={`split-${n}`} label={`Card ${n + 1} of this split`} onRemove={() => onRemoveSibling(n)} />
              ))}
          </ul>
        )}
      </div>
    </div>
  )
}

/** One thing a draft waits on, with a way to drop it. */
function Waits({ label, onRemove, mono }: { label: string; onRemove: () => void; mono?: boolean }) {
  return (
    <li className="flex items-center gap-1 border border-line bg-fill pl-1.5">
      <span className={mono ? 'font-mono' : undefined}>{label}</span>
      <button
        type="button"
        onClick={onRemove}
        aria-label={`Remove ${label}`}
        className="flex h-5 w-5 items-center justify-center opacity-70 transition hover:bg-fill-hover hover:opacity-100"
      >
        <X size={10} strokeWidth={2} aria-hidden="true" />
      </button>
    </li>
  )
}

function toNewCard(d: DraftCard, checkpointId: string | null): NewCard {
  return {
    title: d.title,
    kind: d.kind,
    priority: d.priority,
    model: d.model,
    useWorktree: d.useWorktree,
    prompt: d.prompt,
    details: d.details,
    acceptance: d.acceptance.map((text) => ({ id: crypto.randomUUID(), text, done: false })),
    tags: d.tags.map((label) => ({ label, tone: null })),
    checkpointId,
    dependsOn: d.dependsOn.map((x) => x.id),
  }
}
