import { useRef, useState } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, fn, userEvent, waitFor, within } from 'storybook/test'
import { ArrowRight, Eraser, LayoutTemplate, Maximize2 } from 'lucide-react'
import { KanbanBoard } from './KanbanBoard'
import type { KanbanColumnData, KanbanMove } from './KanbanBoard'
import { KanbanCard } from './KanbanCard'
import type { KanbanCardTag } from './KanbanCard'
import { KanbanCardEditor } from './KanbanCardEditor'
import type { KanbanCardDraft, KanbanPerson } from './KanbanCardEditor'
import { Button } from '../ui/Button'
import { Checklist, ChecklistProgress } from '../ui/Checklist'
import type { ChecklistItem } from '../ui/Checklist'
import { OverlaySection } from '../ui/Overlay'
import { SelectField } from '../ui/SelectField'
import { dragTo, pickUp } from '../../mocks/drag'
import { watchAdded } from '../../mocks/watchAdded'

interface Task {
  id: string
  title: string
  description?: string
  tags?: KanbanCardTag[]
  assignee?: string
  checklist?: ChecklistItem[]
  estimate?: string
}

/**
 * The editor's draft, extended with this board's own fields. They're edited
 * through the editor's slots and come back in `onSave` like the built-ins.
 */
interface TaskDraft extends KanbanCardDraft {
  checklist: ChecklistItem[]
  estimate: string
}

const initial: KanbanColumnData<Task>[] = [
  {
    id: 'backlog',
    title: 'Backlog',
    items: [
      { id: 'HB-101', title: 'Import sprite sheet', description: 'PNG strips with a fixed frame width.', tags: [{ label: 'Import' }] },
      { id: 'HB-102', title: 'Frame data table', tags: [{ label: 'UI' }], assignee: 'Sam' },
      { id: 'HB-103', title: 'Export to JSON', description: 'Match the engine schema exactly, boxes in local frame space.' },
    ],
  },
  {
    id: 'doing',
    title: 'In progress',
    accent: 'var(--color-accent)',
    limit: 2,
    items: [
      {
        id: 'HB-104',
        title: 'Hurtbox editor',
        tags: [{ label: 'Editor', tone: 'accent' }],
        assignee: 'Kai',
        estimate: '5',
        checklist: [
          { id: 'c1', text: 'Resize from any edge or corner', done: true },
          { id: 'c2', text: 'Shift constrains to the dominant axis', done: false },
          { id: 'c3', text: 'Arrow keys nudge by 1px', done: false },
        ],
      },
      { id: 'HB-105', title: 'Onion skinning', assignee: 'Sam' },
    ],
  },
  {
    id: 'review',
    title: 'Review',
    accent: 'var(--color-warn)',
    items: [{ id: 'HB-106', title: 'Undo / redo stack', tags: [{ label: 'Blocked', tone: 'danger' }], assignee: 'Ari' }],
  },
  { id: 'done', title: 'Done', items: [] },
]

const people: KanbanPerson[] = [
  { id: 'Ari', name: 'Ari' },
  { id: 'Kai', name: 'Kai' },
  { id: 'Sam', name: 'Sam' },
]

const tagSuggestions: KanbanCardTag[] = [
  { label: 'Editor', tone: 'accent' },
  { label: 'Blocked', tone: 'danger' },
  { label: 'Needs art', tone: 'warn' },
  { label: 'Import' },
  { label: 'UI' },
]

type Editing = { kind: 'edit'; id: string } | { kind: 'new'; columnId: string } | null

function Board({
  onMove,
  onSave,
  onTemplate,
}: {
  onMove: (move: KanbanMove) => void
  onSave: (draft: KanbanCardDraft) => void
  /** An extra button in the Add row, beside "Add". */
  onTemplate: (columnId: string) => void
}) {
  const [columns, setColumns] = useState(initial)
  const next = useRef(107)
  const [editing, setEditing] = useState<Editing>(null)

  const column =
    editing?.kind === 'edit' ? columns.find((c) => c.items.some((i) => i.id === editing.id)) : undefined
  const task = editing?.kind === 'edit' ? column?.items.find((i) => i.id === editing.id) : undefined

  const card: TaskDraft | null =
    editing?.kind === 'new'
      ? { title: '', description: '', columnId: editing.columnId, assigneeId: null, tags: [], checklist: [], estimate: '' }
      : task && column
        ? {
            title: task.title,
            description: task.description ?? '',
            columnId: column.id,
            assigneeId: task.assignee ?? null,
            tags: task.tags ?? [],
            checklist: task.checklist ?? [],
            estimate: task.estimate ?? '',
          }
        : null

  function save(draft: TaskDraft) {
    onSave(draft)
    const fields = {
      title: draft.title,
      description: draft.description || undefined,
      assignee: draft.assigneeId ?? undefined,
      tags: draft.tags,
      checklist: draft.checklist,
      estimate: draft.estimate || undefined,
    }
    setColumns((cols) => {
      if (editing?.kind === 'new') {
        const created: Task = { id: `HB-${next.current++}`, ...fields }
        return cols.map((c) => (c.id === draft.columnId ? { ...c, items: [...c.items, created] } : c))
      }
      if (!task || !column) return cols
      const updated: Task = { ...task, ...fields }
      // Same column: update in place. Different column: move it to the end.
      return cols.map((c) => {
        if (c.id === column.id && c.id === draft.columnId)
          return { ...c, items: c.items.map((i) => (i.id === updated.id ? updated : i)) }
        if (c.id === column.id) return { ...c, items: c.items.filter((i) => i.id !== updated.id) }
        if (c.id === draft.columnId) return { ...c, items: [...c.items, updated] }
        return c
      })
    })
  }

  /** The right click menu's Move to: the card goes to the foot of that column. */
  function moveTo(t: Task, toColumnId: string) {
    const fromColumnId = columns.find((c) => c.items.some((i) => i.id === t.id))!.id
    const target = columns.find((c) => c.id === toColumnId)!
    setColumns((cols) =>
      cols.map((c) => {
        if (c.id === fromColumnId) return { ...c, items: c.items.filter((i) => i.id !== t.id) }
        if (c.id === toColumnId) return { ...c, items: [...c.items, t] }
        return c
      }),
    )
    onMove({ itemId: t.id, fromColumnId, toColumnId, toIndex: target.items.length })
  }

  function clearColumn(columnId: string) {
    setColumns((cols) => cols.map((c) => (c.id === columnId ? { ...c, items: [] } : c)))
  }

  function remove() {
    if (editing?.kind !== 'edit') return
    setColumns((cols) => cols.map((c) => ({ ...c, items: c.items.filter((i) => i.id !== editing.id) })))
  }

  return (
    <>
      <KanbanBoard
        columns={columns.map((c) =>
          // A header action: clear out a finished column (the app batches its Done cards).
          c.id === 'done' && c.items.length > 0
            ? {
                ...c,
                actions: (
                  <Button size="sm" variant="ghost" icon={Eraser} className="-my-1.5" onClick={() => clearColumn(c.id)}>
                    Clear
                  </Button>
                ),
              }
            : c,
        )}
        onChange={(cols, move) => {
          setColumns(cols)
          onMove(move)
        }}
        onOpenCard={(t) => setEditing({ kind: 'edit', id: t.id })}
        onAddCard={(columnId) => setEditing({ kind: 'new', columnId })}
        addActions={[{ label: 'Template', icon: LayoutTemplate, onSelect: onTemplate }]}
        cardMenu={(t) => [
          { label: 'Open', icon: Maximize2, onSelect: () => setEditing({ kind: 'edit', id: t.id }) },
          'separator',
          ...columns
            .filter((c) => !c.items.some((i) => i.id === t.id))
            .map((c) => ({ label: `Move to ${c.title}`, icon: ArrowRight, onSelect: () => moveTo(t, c.id) })),
        ]}
        renderCard={(t) => (
          <KanbanCard
            code={t.id}
            title={t.title}
            description={t.description}
            tags={t.tags}
            assignee={t.assignee ? { name: t.assignee } : undefined}
            footer={t.checklist?.length ? <ChecklistProgress items={t.checklist} /> : undefined}
          />
        )}
        className="h-[32rem]"
      />

      <KanbanCardEditor
        open={editing !== null}
        onClose={() => setEditing(null)}
        card={card}
        isNew={editing?.kind === 'new'}
        code={task?.id}
        columns={columns}
        people={people}
        tagSuggestions={tagSuggestions}
        onSave={save}
        onDelete={remove}
        aside={({ draft, update }) => (
          <SelectField
            label="Estimate"
            value={draft.estimate}
            onChange={(estimate) => update({ estimate })}
            placeholder="Not estimated"
            options={['1', '2', '3', '5', '8', '13'].map((n) => ({
              value: n,
              label: `${n} point${n === '1' ? '' : 's'}`,
            }))}
          />
        )}
      >
        {({ draft, update }) => (
          <>
            <OverlaySection title="Checklist" actions={<ChecklistProgress items={draft.checklist} />}>
              <Checklist items={draft.checklist} onChange={(checklist) => update({ checklist })} />
            </OverlaySection>
            {/* Display-only content needs nothing from the draft. */}
            {task && (
              <OverlaySection title="Activity">
                <p className="text-xs text-fg-faint">
                  <span className="font-mono">{task.id}</span> created in Backlog.
                </p>
              </OverlaySection>
            )}
          </>
        )}
      </KanbanCardEditor>
    </>
  )
}

const meta = {
  title: 'Kanban/KanbanBoard',
  component: Board,
  args: { onMove: fn(), onSave: fn(), onTemplate: fn() },
  parameters: { layout: 'padded' },
} satisfies Meta<typeof Board>

export default meta
type Story = StoryObj<typeof meta>

export const Default: Story = {}

/** Space to lift, → to the next column, Space to drop. */
export const KeyboardMove: Story = {
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement)
    const card = canvas.getByText('Undo / redo stack').closest('[role="button"]') as HTMLElement
    card.focus()
    await userEvent.keyboard(' ')
    await userEvent.keyboard('{ArrowRight}')
    await userEvent.keyboard(' ')

    await waitFor(() =>
      expect(args.onMove).toHaveBeenCalledWith(
        expect.objectContaining({ itemId: 'HB-106', fromColumnId: 'review', toColumnId: 'done' }),
      ),
    )
    const done = canvas.getByRole('region', { name: 'Done' })
    await expect(within(done).getByText('Undo / redo stack')).toBeInTheDocument()
  },
}

// The editor is portalled to <body>, so these query the whole document.
const page = () => within(document.body)

/** Right click a card: its menu at the pointer; arrows and Enter pick Move to Done. */
export const RightClickMenu: Story = {
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement)
    const card = canvas.getByText('Frame data table').closest('[role="button"]') as HTMLElement
    await userEvent.pointer({ keys: '[MouseRight]', target: card })
    const menu = await page().findByRole('menu', { name: 'Card actions' })
    // Its own column isn't offered.
    await expect(within(menu).queryByRole('menuitem', { name: 'Move to Backlog' })).toBeNull()
    await userEvent.keyboard('{End}{Enter}')
    await waitFor(() => expect(page().queryByRole('menu')).toBeNull())
    await expect(args.onMove).toHaveBeenCalledWith(
      expect.objectContaining({ itemId: 'HB-102', fromColumnId: 'backlog', toColumnId: 'done' }),
    )
    await expect(within(canvas.getByRole('region', { name: 'Done' })).getByText('Frame data table')).toBeInTheDocument()

    // Open, from the menu: the same as a click. Escape on a menu closes only the menu.
    await userEvent.pointer({ keys: '[MouseRight]', target: canvas.getByText('Onion skinning') })
    await page().findByRole('menu', { name: 'Card actions' })
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(page().queryByRole('menu')).toBeNull())
    await userEvent.pointer({ keys: '[MouseRight]', target: canvas.getByText('Onion skinning') })
    await userEvent.click(await page().findByRole('menuitem', { name: 'Open' }))
    await expect(await page().findByRole('dialog', { name: 'Edit Onion skinning' })).toBeInTheDocument()
  },
}

/** Enter on a focused card opens the editor; Escape (nothing changed) closes and hands focus back. */
export const OpenWithKeyboard: Story = {
  play: async ({ canvasElement, args }) => {
    const card = within(canvasElement)
      .getByText('Hurtbox editor')
      .closest('[role="button"]') as HTMLElement
    card.focus()
    await userEvent.keyboard('{Enter}')

    const dialog = await page().findByRole('dialog', { name: 'Edit Hurtbox editor' })
    await expect(within(dialog).getByLabelText('Title')).toHaveValue('Hurtbox editor')
    await expect(within(dialog).getByLabelText('Assignee')).toHaveTextContent('Kai')
    await expect(within(dialog).getByRole('button', { name: 'Save' })).toBeDisabled()

    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(page().queryByRole('dialog')).toBeNull())
    await expect(card).toHaveFocus()
    await expect(args.onMove).not.toHaveBeenCalled()
  },
}

/** Edit the title and description, Ctrl+Enter saves, and the card on the board updates. */
export const EditAndSave: Story = {
  play: async ({ canvasElement, args }) => {
    await userEvent.click(within(canvasElement).getByText('Frame data table'))
    const dialog = await page().findByRole('dialog', { name: 'Edit Frame data table' })

    const title = within(dialog).getByLabelText('Title')
    await userEvent.clear(title)
    await userEvent.type(title, 'Frame data panel')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Edit Description' }))
    await userEvent.type(within(dialog).getByLabelText('Description'), 'Startup, active, recovery.')
    await userEvent.keyboard('{Control>}{Enter}{/Control}')

    await waitFor(() => expect(page().queryByRole('dialog')).toBeNull())
    await expect(args.onSave).toHaveBeenCalledWith(
      expect.objectContaining({ title: 'Frame data panel', description: 'Startup, active, recovery.' }),
    )
    const backlog = within(canvasElement).getByRole('region', { name: 'Backlog' })
    await expect(within(backlog).getByText('Frame data panel')).toBeInTheDocument()
    await expect(within(backlog).getByText('Startup, active, recovery.')).toBeInTheDocument()
  },
}

/** Changing Status and saving moves the card to that column. */
export const MoveViaStatus: Story = {
  play: async ({ canvasElement }) => {
    await userEvent.click(within(canvasElement).getByText('Onion skinning'))
    const dialog = await page().findByRole('dialog', { name: 'Edit Onion skinning' })
    await userEvent.click(within(dialog).getByLabelText('Status'))
    await userEvent.click(await page().findByRole('option', { name: 'Done' }))
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }))

    const done = within(canvasElement).getByRole('region', { name: 'Done' })
    await waitFor(() => expect(within(done).getByText('Onion skinning')).toBeInTheDocument())
  },
}

/** Tags: a known one picks up its tone and spelling; Enter adds without saving; Backspace removes. */
export const EditTags: Story = {
  play: async ({ canvasElement }) => {
    await userEvent.click(within(canvasElement).getByText('Export to JSON'))
    const dialog = await page().findByRole('dialog', { name: 'Edit Export to JSON' })
    const tags = within(dialog).getByLabelText('Tags')

    await userEvent.type(tags, 'blocked{Enter}')
    await userEvent.type(tags, 'Schema,')
    await expect(page().getByRole('dialog', { name: 'Edit Export to JSON' })).toBeInTheDocument()
    await expect(within(dialog).getByRole('button', { name: 'Remove Blocked' })).toBeInTheDocument()
    await expect(within(dialog).getByRole('button', { name: 'Remove Schema' })).toBeInTheDocument()

    await userEvent.type(tags, '{Backspace}')
    await expect(within(dialog).queryByRole('button', { name: 'Remove Schema' })).toBeNull()

    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }))
    const backlog = within(canvasElement).getByRole('region', { name: 'Backlog' })
    await waitFor(() => expect(within(backlog).getByText('Blocked')).toBeInTheDocument())
  },
}

/** Leaving with unsaved edits asks first: Keep editing returns, Discard throws the edits away. */
export const DiscardChanges: Story = {
  play: async ({ canvasElement, args }) => {
    await userEvent.click(within(canvasElement).getByText('Hurtbox editor'))
    const dialog = await page().findByRole('dialog', { name: 'Edit Hurtbox editor' })
    await userEvent.type(within(dialog).getByLabelText('Title'), ' v2')

    await userEvent.keyboard('{Escape}')
    await page().findByRole('dialog', { name: 'Discard changes?' })
    await userEvent.click(page().getByRole('button', { name: 'Keep editing' }))
    await waitFor(() => expect(page().queryByRole('dialog', { name: 'Discard changes?' })).toBeNull())
    await expect(within(dialog).getByLabelText('Title')).toHaveValue('Hurtbox editor v2')

    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    await userEvent.click(await page().findByRole('button', { name: 'Discard' }))
    await waitFor(() => expect(page().queryByRole('dialog')).toBeNull())

    await expect(args.onSave).not.toHaveBeenCalled()
    await expect(within(canvasElement).getByText('Hurtbox editor')).toBeInTheDocument()
  },
}

/** "Add" opens an empty editor with the title focused; an empty title is refused; Enter creates. */
export const CreateCard: Story = {
  play: async ({ canvasElement }) => {
    const done = within(canvasElement).getByRole('region', { name: 'Done' })
    await userEvent.click(within(done).getByRole('button', { name: 'Add' }))

    const dialog = await page().findByRole('dialog', { name: 'New card' })
    const title = within(dialog).getByLabelText('Title')
    await expect(title).toHaveFocus()
    await expect(within(dialog).getByLabelText('Status')).toHaveTextContent('Done')

    await userEvent.click(within(dialog).getByRole('button', { name: 'Create' }))
    await expect(await within(dialog).findByText('A card needs a title.')).toBeInTheDocument()

    await userEvent.type(title, 'Ship it{Enter}')
    await waitFor(() => expect(page().queryByRole('dialog')).toBeNull())
    await expect(within(done).getByText('Ship it')).toBeInTheDocument()
  },
}

/** An extra Add row action reports the column it was clicked in. */
export const AddRowAction: Story = {
  play: async ({ canvasElement, args }) => {
    const review = within(canvasElement).getByRole('region', { name: 'Review' })
    await userEvent.click(within(review).getByRole('button', { name: 'Template' }))
    await expect(args.onTemplate).toHaveBeenCalledWith('review')
    await expect(page().queryByRole('dialog')).toBeNull()
  },
}

/** A column header action: Done gets Clear once it has cards, and clearing empties it. */
export const ColumnHeaderAction: Story = {
  play: async ({ canvasElement }) => {
    const done = within(canvasElement).getByRole('region', { name: 'Done' })
    await expect(within(done).queryByRole('button', { name: 'Clear' })).toBeNull()
    await userEvent.pointer({ keys: '[MouseRight]', target: within(canvasElement).getByText('Onion skinning') })
    await userEvent.click(await page().findByRole('menuitem', { name: 'Move to Done' }))
    await expect(within(done).getByText('Onion skinning')).toBeInTheDocument()
    await userEvent.click(within(done).getByRole('button', { name: 'Clear' }))
    await expect(within(done).queryByText('Onion skinning')).toBeNull()
  },
}

/** Delete asks for confirmation, then removes the card. */
export const DeleteCard: Story = {
  play: async ({ canvasElement }) => {
    await userEvent.click(within(canvasElement).getByText('Import sprite sheet'))
    const dialog = await page().findByRole('dialog', { name: 'Edit Import sprite sheet' })
    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete' }))

    const confirm = await page().findByRole('dialog', { name: 'Delete card?' })
    await userEvent.click(within(confirm).getByRole('button', { name: 'Delete' }))

    await waitFor(() => expect(page().queryByRole('dialog')).toBeNull())
    await expect(within(canvasElement).queryByText('Import sprite sheet')).toBeNull()
  },
}

/** Slot content is part of the draft: tick and add checklist items, set an estimate, save: all of it lands. */
export const EditCustomFields: Story = {
  play: async ({ canvasElement, args }) => {
    await userEvent.click(within(canvasElement).getByText('Hurtbox editor'))
    const dialog = await page().findByRole('dialog', { name: 'Edit Hurtbox editor' })
    await expect(within(dialog).getByText('1 / 3')).toBeInTheDocument()

    await userEvent.click(within(dialog).getByRole('checkbox', { name: 'Shift constrains to the dominant axis' }))
    await userEvent.type(within(dialog).getByLabelText('New checklist item'), 'Snap to pixel grid{Enter}')
    await expect(within(dialog).getByText('2 / 4')).toBeInTheDocument()

    // Keyboard on the dropdown: open, type-ahead to "8 points", Enter picks.
    const estimate = within(dialog).getByLabelText('Estimate')
    estimate.focus()
    await userEvent.keyboard('{ArrowDown}8{Enter}')
    await expect(estimate).toHaveTextContent('8 points')

    // Ctrl+Enter from inside the slot content still saves.
    within(dialog).getByLabelText('New checklist item').focus()
    await userEvent.keyboard('{Control>}{Enter}{/Control}')
    await waitFor(() => expect(page().queryByRole('dialog')).toBeNull())

    await expect(args.onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        estimate: '8',
        checklist: expect.arrayContaining([
          expect.objectContaining({ text: 'Shift constrains to the dominant axis', done: true }),
          expect.objectContaining({ text: 'Snap to pixel grid', done: false }),
        ]),
      }),
    )
    const doing = within(canvasElement).getByRole('region', { name: 'In progress' })
    await expect(within(doing).getByText('2 / 4')).toBeInTheDocument()
  },
}

/** Escape with a dropdown open closes the dropdown only; the next Escape closes the editor. */
export const DropdownEscape: Story = {
  play: async ({ canvasElement }) => {
    await userEvent.click(within(canvasElement).getByText('Onion skinning'))
    const dialog = await page().findByRole('dialog', { name: 'Edit Onion skinning' })
    await userEvent.click(within(dialog).getByLabelText('Assignee'))
    await page().findByRole('listbox')

    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(page().queryByRole('listbox')).toBeNull())
    await expect(page().getByRole('dialog', { name: 'Edit Onion skinning' })).toBeInTheDocument()

    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(page().queryByRole('dialog')).toBeNull())
  },
}

/** With `canMove` disabling some columns mid-drag, keyboard moves still reach an allowed column. */
export const KeyboardMoveWithRules: Story = {
  render: (args) => <RulesBoard {...args} />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const card = canvas.getByText('Import sprite sheet').closest('[role="button"]') as HTMLElement
    card.focus()
    await userEvent.keyboard(' ')
    await userEvent.keyboard('{ArrowRight}')
    await userEvent.keyboard(' ')
    const doing = canvas.getByRole('region', { name: 'In progress' })
    await waitFor(() => expect(within(doing).getByText('Import sprite sheet')).toBeInTheDocument())
  },
}

/**
 * Mouse drops by a column's edges land in that column: its header, its foot,
 * a pixel in from either side. Mid-drag the card already shows there, and
 * that's where it stays. Done starts empty.
 */
export const PointerDropAtEdges: Story = {
  render: (args) => <LateBoard {...args} />,
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement)
    const edges = (r: DOMRect) => [
      { edge: 'top', x: r.left + r.width / 2, y: r.top + 4 },
      { edge: 'bottom', x: r.left + r.width / 2, y: r.bottom - 4 },
      { edge: 'left', x: r.left + 3, y: r.top + r.height / 2 },
      { edge: 'right', x: r.right - 3, y: r.top + r.height / 2 },
    ]
    for (const i of [0, 1, 2, 3]) {
      for (const name of ['Done', 'In progress']) {
        const column = canvas.getByRole('region', { name })
        const { x, y } = edges(column.getBoundingClientRect())[i]
        const hand = pickUp(cardEl(canvasElement, 'Frame data table'))
        await hand.moveTo(x, y)
        await expect(within(column).getByText('Frame data table')).toBeInTheDocument()
        await hand.drop()
        await new Promise((r) => setTimeout(r, 300))
        await expect(within(column).getByText('Frame data table')).toBeInTheDocument()
      }
    }
    await expect(args.onMove).toHaveBeenCalledTimes(8)
  },
}

/** A mouse over a column the card can't enter: the card waits back home, and dropping there changes nothing. */
export const PointerOverBlockedColumn: Story = {
  render: (args) => <RulesBoard {...args} />,
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement)
    const backlog = canvas.getByRole('region', { name: 'Backlog' })
    const review = canvas.getByRole('region', { name: 'Review' })
    const r = review.getBoundingClientRect()
    const hand = pickUp(cardEl(backlog, 'Export to JSON'))
    // Level with the foot of Backlog, so the waiting card has nowhere new to sit.
    await hand.moveTo(r.left + r.width / 2, backlog.getBoundingClientRect().bottom - 4)
    await expect(review).toHaveAttribute('aria-disabled', 'true')
    await expect(within(backlog).getByText('Export to JSON')).toBeInTheDocument()
    await hand.drop()
    await expect(within(backlog).getByText('Export to JSON')).toBeInTheDocument()
    await expect(args.onMove).not.toHaveBeenCalled()

    // And an allowed column still takes it, by the mouse too.
    const doing = canvas.getByRole('region', { name: 'In progress' })
    const d = doing.getBoundingClientRect()
    await dragTo(cardEl(backlog, 'Export to JSON'), d.right - 3, d.bottom - 4)
    await waitFor(() => expect(within(doing).getByText('Export to JSON')).toBeInTheDocument())
  },
}

function RulesBoard({ onMove }: { onMove: (move: KanbanMove) => void }) {
  const [columns, setColumns] = useState(initial)
  return (
    <KanbanBoard
      columns={columns}
      // Backlog may only go to In progress; Review and Done are off limits.
      canMove={(_item, from, to) => from !== 'backlog' || to === 'doing'}
      onChange={(cols, move) => {
        setColumns(cols)
        onMove(move)
      }}
      renderCard={(t) => <KanbanCard code={t.id} title={t.title} />}
      className="h-[32rem]"
    />
  )
}

/**
 * A parent that applies the move a beat late, like an optimistic mutation: the
 * card shows in Done from the first frame after the drop, never flashes back
 * in Review, and the drag ghost settles on its new spot.
 */
export const DropWithLateParent: Story = {
  render: (args) => <LateBoard {...args} />,
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement)
    const review = canvas.getByRole('region', { name: 'Review' })
    const done = canvas.getByRole('region', { name: 'Done' })
    cardEl(canvasElement, 'Undo / redo stack').focus()
    await userEvent.keyboard(' ')
    await userEvent.keyboard('{ArrowRight}')
    const flash = watchAdded(review, 'Undo / redo stack')
    await userEvent.keyboard(' ')

    await expect(within(done).getByText('Undo / redo stack')).toBeInTheDocument()
    await expectGhostOn(cardEl(done, 'Undo / redo stack'))
    await expect(args.onMove).toHaveBeenCalledWith(
      expect.objectContaining({ itemId: 'HB-106', fromColumnId: 'review', toColumnId: 'done' }),
    )

    // Past the parent's update and the board's own fallback: still in Done.
    await new Promise((r) => setTimeout(r, 700))
    await expect(within(done).getByText('Undo / redo stack')).toBeInTheDocument()
    await expect(flash.seen()).toBe(false)
  },
}

/** The same late parent, reordering within a column: the new order shows at once and the ghost lands there. */
export const ReorderWithLateParent: Story = {
  render: (args) => <LateBoard {...args} />,
  play: async ({ canvasElement, args }) => {
    const backlog = within(canvasElement).getByRole('region', { name: 'Backlog' })
    const order = () => [...backlog.querySelectorAll('[role="button"]')].map((el) => el.textContent ?? '')
    cardEl(backlog, 'Import sprite sheet').focus()
    await userEvent.keyboard(' ')
    await userEvent.keyboard('{ArrowDown}')
    await userEvent.keyboard(' ')

    await expect(order()[1]).toContain('Import sprite sheet')
    await expectGhostOn(cardEl(backlog, 'Import sprite sheet'))
    await expect(args.onMove).toHaveBeenCalledWith(
      expect.objectContaining({ itemId: 'HB-101', fromColumnId: 'backlog', toColumnId: 'backlog', toIndex: 1 }),
    )
    await new Promise((r) => setTimeout(r, 700))
    await expect(order()[1]).toContain('Import sprite sheet')
  },
}

/** `onChange` returning `false` refuses the move: the card and the ghost go straight back. */
export const RefusedMove: Story = {
  render: (args) => <LateBoard {...args} refuse />,
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement)
    cardEl(canvasElement, 'Undo / redo stack').focus()
    await userEvent.keyboard(' ')
    await userEvent.keyboard('{ArrowRight}')
    await userEvent.keyboard(' ')

    await expect(args.onMove).toHaveBeenCalledWith(expect.objectContaining({ itemId: 'HB-106', toColumnId: 'done' }))
    const review = canvas.getByRole('region', { name: 'Review' })
    await expect(within(review).getByText('Undo / redo stack')).toBeInTheDocument()
    await expect(within(canvas.getByRole('region', { name: 'Done' })).queryByText('Undo / redo stack')).toBeNull()
    await expectGhostOn(cardEl(review, 'Undo / redo stack'))
  },
}

/**
 * Dropping on In progress is an action here (like starting a card), not a
 * placement: mid-drag the whole column lights up and no gap opens in it, the
 * card waits back home, and the drop puts it at the foot. Other columns still
 * open a gap.
 */
export const ZoneDrop: Story = {
  render: (args) => <ZoneBoard {...args} />,
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement)
    const backlog = canvas.getByRole('region', { name: 'Backlog' })
    const doing = canvas.getByRole('region', { name: 'In progress' })
    const review = canvas.getByRole('region', { name: 'Review' })
    const order = (col: HTMLElement) => [...col.querySelectorAll('[role="button"]')].map((el) => el.textContent ?? '')
    const before = order(doing)

    // Over a normal column, a gap opens as usual.
    const hand = pickUp(cardEl(backlog, 'Export to JSON'))
    const rv = review.getBoundingClientRect()
    await hand.moveTo(rv.left + rv.width / 2, rv.top + rv.height / 2)
    await expect(within(review).getByText('Export to JSON')).toBeInTheDocument()
    await expect(review).not.toHaveAttribute('data-drop-zone')

    // Over the zone, over its first card even: the column lights up and keeps its order.
    const first = cardEl(doing, 'Hurtbox editor').getBoundingClientRect()
    await hand.moveTo(first.left + first.width / 2, first.top + 10)
    await expect(doing).toHaveAttribute('data-drop-zone', 'true')
    await expect(order(doing)).toEqual(before)
    await expect(within(backlog).getByText('Export to JSON')).toBeInTheDocument()
    await expect(within(review).queryByText('Export to JSON')).toBeNull()
    await hand.drop()

    await expect(args.onMove).toHaveBeenCalledWith({
      itemId: 'HB-103',
      fromColumnId: 'backlog',
      toColumnId: 'doing',
      toIndex: 2,
    })
    await expect(doing).not.toHaveAttribute('data-drop-zone')
    await expect(order(doing).slice(0, 2)).toEqual(before)
    await expect(order(doing)[2]).toContain('Export to JSON')
    await expectGhostOn(cardEl(doing, 'Export to JSON'))

    // The keyboard reaches it too, with the same highlight.
    cardEl(backlog, 'Frame data table').focus()
    await userEvent.keyboard(' ')
    await userEvent.keyboard('{ArrowRight}')
    await expect(doing).toHaveAttribute('data-drop-zone', 'true')
    await expect(within(backlog).getByText('Frame data table')).toBeInTheDocument()
    await userEvent.keyboard(' ')
    await expect(args.onMove).toHaveBeenLastCalledWith(
      expect.objectContaining({ itemId: 'HB-102', toColumnId: 'doing', toIndex: 3 }),
    )
    await expect(order(doing)[3]).toContain('Frame data table')
  },
}

function ZoneBoard({ onMove }: { onMove: (move: KanbanMove) => void }) {
  const [columns, setColumns] = useState(initial)
  return (
    <KanbanBoard
      columns={columns}
      isZoneDrop={(_item, _from, to) => to === 'doing'}
      onChange={(cols, move) => {
        setColumns(cols)
        onMove(move)
      }}
      renderCard={(t) => <KanbanCard code={t.id} title={t.title} />}
      className="h-[32rem]"
    />
  )
}

const cardEl = (root: HTMLElement, title: string) =>
  [...root.querySelectorAll<HTMLElement>('[role="button"]')].find((el) => el.textContent?.includes(title))!

/** Runs the drop animation to its end and checks the ghost came to rest on `card`. */
async function expectGhostOn(card: HTMLElement) {
  const title = card.textContent ?? ''
  const animation = await waitFor(() => {
    const found = document
      .getAnimations()
      .find(
        (a) =>
          !(a instanceof CSSTransition) &&
          a.effect instanceof KeyframeEffect &&
          a.effect.target?.textContent === title,
      )
    expect(found).toBeDefined()
    return found!
  })
  const ghost = (animation.effect as KeyframeEffect).target as HTMLElement
  animation.finish()
  const at = ghost.getBoundingClientRect()
  const want = card.getBoundingClientRect()
  // A few px of slack: the ghost is tilted a degree.
  await expect(Math.abs(at.left - want.left)).toBeLessThan(6)
  await expect(Math.abs(at.top - want.top)).toBeLessThan(6)
}

/** Applies a move 200ms after it's reported (or, with `refuse`, turns it down). */
function LateBoard({ onMove, refuse = false }: { onMove: (move: KanbanMove) => void; refuse?: boolean }) {
  const [columns, setColumns] = useState(initial)
  return (
    <KanbanBoard
      columns={columns}
      onChange={(cols, move) => {
        onMove(move)
        if (refuse) return false
        setTimeout(() => setColumns(cols), 200)
      }}
      renderCard={(t) => <KanbanCard code={t.id} title={t.title} />}
      className="h-[32rem]"
    />
  )
}

/**
 * Another card changes column while one is held (a run finishing, say): the
 * board shows it, and the drop keeps it there rather than putting back the
 * arrangement from when the drag began.
 */
export const OtherCardMovesMidDrag: Story = {
  render: (args) => <LiveBoard {...args} />,
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement)
    cardEl(canvasElement, 'Undo / redo stack').focus()
    await userEvent.keyboard(' ')
    await userEvent.keyboard('{ArrowRight}')
    live.move('HB-104', 'review')

    const review = canvas.getByRole('region', { name: 'Review' })
    await waitFor(() => expect(within(review).getByText('Hurtbox editor')).toBeInTheDocument())
    await userEvent.keyboard(' ')

    await expect(args.onMove).toHaveBeenCalledWith(
      expect.objectContaining({ itemId: 'HB-106', fromColumnId: 'review', toColumnId: 'done' }),
    )
    await expect(within(canvas.getByRole('region', { name: 'Done' })).getByText('Undo / redo stack')).toBeInTheDocument()
    await new Promise((r) => setTimeout(r, 300))
    await expect(within(review).getByText('Hurtbox editor')).toBeInTheDocument()
    await expect(within(canvas.getByRole('region', { name: 'In progress' })).queryByText('Hurtbox editor')).toBeNull()
  },
}

/** The held card itself moves under the drag: the drag cancels and the card shows where it is now. */
export const HeldCardMovesMidDrag: Story = {
  render: (args) => <LiveBoard {...args} />,
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement)
    const card = cardEl(canvasElement, 'Undo / redo stack')
    card.focus()
    await userEvent.keyboard(' ')
    await userEvent.keyboard('{ArrowRight}')
    live.move('HB-106', 'doing')

    const doing = canvas.getByRole('region', { name: 'In progress' })
    await waitFor(() => expect(within(doing).getByText('Undo / redo stack')).toBeInTheDocument())
    await expect(within(canvas.getByRole('region', { name: 'Done' })).queryByText('Undo / redo stack')).toBeNull()
    // No drag left to drop.
    await userEvent.keyboard(' ')
    await expect(args.onMove).not.toHaveBeenCalled()
  },
}

/** The held card is deleted under the drag: the drag cancels and nothing is reported. */
export const HeldCardRemovedMidDrag: Story = {
  render: (args) => <LiveBoard {...args} />,
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement)
    cardEl(canvasElement, 'Undo / redo stack').focus()
    await userEvent.keyboard(' ')
    await userEvent.keyboard('{ArrowRight}')
    live.remove('HB-106')

    await waitFor(() => expect(canvas.queryByText('Undo / redo stack')).toBeNull())
    await userEvent.keyboard(' ')
    await expect(args.onMove).not.toHaveBeenCalled()
    await expect(canvas.getByText('Hurtbox editor')).toBeInTheDocument()
  },
}

/** Changes the board from outside, as a refetch would. Set by the mounted `LiveBoard`. */
const live = {
  move: (_id: string, _to: string) => {},
  remove: (_id: string) => {},
}

/** Applies drops at once, and takes changes from `live` mid-drag. */
function LiveBoard({ onMove }: { onMove: (move: KanbanMove) => void }) {
  const [columns, setColumns] = useState(initial)
  live.move = (id, to) =>
    setColumns((cols) => {
      const item = cols.flatMap((c) => c.items).find((i) => i.id === id)!
      return cols.map((c) => {
        const items = c.items.filter((i) => i.id !== id)
        return { ...c, items: c.id === to ? [...items, item] : items }
      })
    })
  live.remove = (id) => setColumns((cols) => cols.map((c) => ({ ...c, items: c.items.filter((i) => i.id !== id) })))
  return (
    <KanbanBoard
      columns={columns}
      onChange={(cols, move) => {
        setColumns(cols)
        onMove(move)
      }}
      renderCard={(t) => <KanbanCard code={t.id} title={t.title} />}
      className="h-[32rem]"
    />
  )
}

/** Ctrl/⌘-click (or Ctrl/⌘+Space) selects instead of opening; plain click still opens. */
export const MultiSelect: Story = {
  render: () => <SelectBoard />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const cardEl = (title: string) => canvas.getByText(title).closest('[role="button"]') as HTMLElement
    // One session, so the held Ctrl carries into the clicks.
    const user = userEvent.setup()
    await user.keyboard('{Control>}')
    await user.click(cardEl('Import sprite sheet'))
    await user.click(cardEl('Export to JSON'))
    await user.keyboard('{/Control}')
    await expect(cardEl('Import sprite sheet')).toHaveAttribute('aria-selected', 'true')
    await expect(cardEl('Export to JSON')).toHaveAttribute('aria-selected', 'true')
    await expect(canvas.getByText('2 selected')).toBeInTheDocument()

    // Keyboard: Ctrl+Space toggles the focused card off again.
    cardEl('Export to JSON').focus()
    await user.keyboard('{Control>} {/Control}')
    await expect(cardEl('Export to JSON')).toHaveAttribute('aria-selected', 'false')
    await expect(canvas.getByText('1 selected')).toBeInTheDocument()
  },
}

/** Ctrl-click in another column: the old column's cards drop out, and the count is only the new column's. */
export const MultiSelectOneColumn: Story = {
  render: () => <SelectBoard />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const cardEl = (title: string) => canvas.getByText(title).closest('[role="button"]') as HTMLElement
    const user = userEvent.setup()
    await user.keyboard('{Control>}')
    await user.click(cardEl('Import sprite sheet'))
    await user.click(cardEl('Export to JSON'))
    await user.click(cardEl('Hurtbox editor'))
    await user.keyboard('{/Control}')
    await expect(cardEl('Import sprite sheet')).toHaveAttribute('aria-selected', 'false')
    await expect(cardEl('Export to JSON')).toHaveAttribute('aria-selected', 'false')
    await expect(cardEl('Hurtbox editor')).toHaveAttribute('aria-selected', 'true')
    await expect(canvas.getByText('1 selected')).toBeInTheDocument()

    // The keyboard follows the same rule.
    cardEl('Undo / redo stack').focus()
    await user.keyboard('{Control>} {/Control}')
    await expect(cardEl('Hurtbox editor')).toHaveAttribute('aria-selected', 'false')
    await expect(cardEl('Undo / redo stack')).toHaveAttribute('aria-selected', 'true')
    await expect(canvas.getByText('1 selected')).toBeInTheDocument()
  },
}

/** A selected card is outlined in accent with an accent wash over it, so a selection reads at a glance. */
export const SelectedHighlight: Story = {
  render: () => <SelectBoard initialSelected={['HB-102', 'HB-103']} />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const cardEl = (title: string) => canvas.getByText(title).closest('[role="button"]') as HTMLElement
    const accent = getComputedStyle(document.documentElement).getPropertyValue('--color-accent').trim()
    const selected = getComputedStyle(cardEl('Frame data table'))
    await expect(selected.outlineStyle).toBe('solid')
    await expect(selected.outlineWidth).toBe('2px')
    await expect(selected.outlineColor).toBe(rgb(accent))
    await expect(getComputedStyle(cardEl('Frame data table'), '::after').backgroundColor).not.toBe('rgba(0, 0, 0, 0)')
    const plain = getComputedStyle(cardEl('Import sprite sheet'))
    await expect(plain.outlineStyle).toBe('none')
  },
}

/** `#34d399` as the `rgb(…)` computed styles report. */
function rgb(hex: string) {
  const n = parseInt(hex.slice(1), 16)
  return `rgb(${n >> 16}, ${(n >> 8) & 255}, ${n & 255})`
}

/**
 * Dragging a selected card carries the selection: a ghost for each card under
 * the pointer, the others faded where they wait, and one move for them all.
 */
export const GroupDrag: Story = {
  args: { onMove: fn() },
  render: (args) => <SelectBoard {...args} initialSelected={['HB-101', 'HB-103']} />,
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement)
    const backlog = canvas.getByRole('region', { name: 'Backlog' })
    const review = canvas.getByRole('region', { name: 'Review' })
    const hand = pickUp(cardEl(backlog, 'Import sprite sheet'))
    const rv = review.getBoundingClientRect()
    await hand.moveTo(rv.left + rv.width / 2, rv.bottom - 20)

    const ghost = document.querySelector<HTMLElement>('[data-group-ghost]')!
    await expect(ghost).toBeInTheDocument()
    await expect(ghost.querySelectorAll('[data-ghost]')).toHaveLength(2)
    await expect(within(ghost).getByText('Import sprite sheet')).toBeInTheDocument()
    await expect(within(ghost).getByText('Export to JSON')).toBeInTheDocument()
    await expect(within(ghost).getByLabelText('2 cards')).toBeInTheDocument()
    // The one riding along waits in its column as a placeholder.
    await expect(getComputedStyle(cardEl(backlog, 'Export to JSON')).opacity).toBe('0.3')
    await hand.drop()

    await expect(args.onMove).toHaveBeenCalledWith(
      expect.objectContaining({ itemId: 'HB-101', fromColumnId: 'backlog', toColumnId: 'review', toIndex: 1, itemIds: ['HB-101', 'HB-103'] }),
    )
    const order = [...review.querySelectorAll('[role="button"]')].map((el) => el.textContent ?? '')
    await expect(order).toHaveLength(3)
    await expect(order[1]).toContain('Import sprite sheet')
    await expect(order[2]).toContain('Export to JSON')
    await expect(within(backlog).queryByText('Export to JSON')).toBeNull()
  },
}

/** An unselected card drags alone, even while others are selected. */
export const UnselectedDragsAlone: Story = {
  args: { onMove: fn() },
  render: (args) => <SelectBoard {...args} initialSelected={['HB-101', 'HB-103']} />,
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement)
    const backlog = canvas.getByRole('region', { name: 'Backlog' })
    const review = canvas.getByRole('region', { name: 'Review' })
    const hand = pickUp(cardEl(backlog, 'Frame data table'))
    const rv = review.getBoundingClientRect()
    await hand.moveTo(rv.left + rv.width / 2, rv.bottom - 20)
    await expect(document.querySelector('[data-group-ghost]')).toBeNull()
    await hand.drop()

    const move = (args.onMove as ReturnType<typeof fn>).mock.calls[0][0] as KanbanMove
    await expect(move).toEqual(expect.objectContaining({ itemId: 'HB-102', toColumnId: 'review' }))
    await expect(move.itemIds).toBeUndefined()
    await expect(within(backlog).getByText('Import sprite sheet')).toBeInTheDocument()
    await expect(within(backlog).getByText('Export to JSON')).toBeInTheDocument()
  },
}

/** A column one card of the selection can't enter is closed to the whole selection. */
export const GroupBlockedColumn: Story = {
  render: () => (
    <SelectBoard
      initialSelected={['HB-101', 'HB-102']}
      canMove={(t, _from, to) => to !== 'done' || t.id !== 'HB-102'}
    />
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const backlog = canvas.getByRole('region', { name: 'Backlog' })
    const hand = pickUp(cardEl(backlog, 'Import sprite sheet'))
    await hand.moveTo(window.innerWidth / 2, 200)
    await expect(canvas.getByRole('region', { name: 'Done' })).toHaveAttribute('aria-disabled', 'true')
    await expect(canvas.getByRole('region', { name: 'Review' })).not.toHaveAttribute('aria-disabled')
    await hand.drop()
  },
}

function SelectBoard({
  onMove,
  initialSelected = [],
  canMove,
}: {
  onMove?: (move: KanbanMove) => void
  initialSelected?: string[]
  canMove?: (item: Task, from: string, to: string) => boolean
}) {
  const [columns, setColumns] = useState(initial)
  const [selected, setSelected] = useState<Set<string>>(new Set(initialSelected))
  return (
    <>
      <p className="mb-2 text-xs text-fg-muted">{selected.size} selected</p>
      <KanbanBoard
        columns={columns}
        onChange={(cols, move) => {
          setColumns(cols)
          onMove?.(move)
        }}
        canMove={canMove}
        selectedIds={selected}
        onSelectionChange={setSelected}
        renderCard={(t) => <KanbanCard code={t.id} title={t.title} />}
        className="h-[28rem]"
      />
    </>
  )
}

const many: KanbanColumnData<Task> = {
  id: 'many',
  title: 'Many',
  items: Array.from({ length: 14 }, (_, i) => ({ id: `HB-${200 + i}`, title: `Task number ${i + 1}` })),
}

/** Columns size to their cards and stop at the board height, where the list scrolls. */
export const MixedHeights: Story = {
  render: () => (
    <KanbanBoard
      columns={[{ id: 'empty', title: 'Empty', items: [] }, initial[1], many]}
      onChange={() => {}}
      onAddCard={() => {}}
      renderCard={(t) => <KanbanCard code={t.id} title={t.title} />}
      className="h-[32rem]"
    />
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const height = (name: string) => canvas.getByRole('region', { name }).getBoundingClientRect().height
    await expect(height('Empty')).toBeLessThan(height('In progress'))
    await expect(height('In progress')).toBeLessThan(height('Many'))
    await expect(within(canvas.getByRole('region', { name: 'Many' })).getByRole('button', { name: /Add/ })).toBeVisible()
  },
}
