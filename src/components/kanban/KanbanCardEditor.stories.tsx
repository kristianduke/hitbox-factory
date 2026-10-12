import { useState } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, fn, userEvent, waitFor, within } from 'storybook/test'
import { Button } from '../ui/Button'
import type { Tag } from '../ui/TagInput'
import { KanbanCardEditor } from './KanbanCardEditor'
import type { KanbanCardDraft } from './KanbanCardEditor'

const columns = [
  { id: 'backlog', title: 'Backlog' },
  { id: 'running', title: 'Running', accent: 'var(--color-accent)' },
  { id: 'needs_input', title: 'Needs input', accent: 'var(--color-warn)' },
]

const initial: KanbanCardDraft = {
  title: 'Save system',
  description: 'Add a save system.',
  columnId: 'running',
  assigneeId: null,
  tags: [],
}

/**
 * The card is changed from outside while the editor is open, the way an
 * agent finishing moves it, or a refetch catches up.
 */
function Harness({
  onSave,
  onHandOff,
  tagSuggestions,
  isNew = false,
}: {
  onSave: (d: KanbanCardDraft) => void
  /** Shows a footer action that takes the live draft elsewhere. */
  onHandOff?: (d: KanbanCardDraft) => void
  tagSuggestions?: Tag[]
  isNew?: boolean
}) {
  const [card, setCard] = useState(isNew ? { ...initial, title: '', description: '', columnId: 'backlog' } : initial)
  return (
    <>
      <Button onClick={() => setCard((c) => ({ ...c, columnId: 'needs_input' }))}>Agent finishes (outside change)</Button>
      <KanbanCardEditor
        open
        card={card}
        code={isNew ? undefined : 'FGT-2'}
        isNew={isNew}
        columns={columns}
        tagSuggestions={tagSuggestions}
        onSave={onSave}
        onClose={() => {}}
        footerActions={onHandOff && (({ draft }) => <Button onClick={() => onHandOff(draft)}>Hand off</Button>)}
      />
    </>
  )
}

const meta = {
  title: 'Kanban/KanbanCardEditor',
  component: Harness,
  args: { onSave: fn() },
  parameters: { layout: 'fullscreen' },
} satisfies Meta<typeof Harness>

export default meta
type Story = StoryObj<typeof meta>

const page = () => within(document.body)

/** Untouched: the draft follows the change, and there's nothing to save or discard. */
export const FollowsOutsideChanges: Story = {
  play: async () => {
    const dialog = await page().findByRole('dialog', { name: /Save system/ })
    await expect(within(dialog).getByLabelText('Status')).toHaveTextContent('Running')
    await userEvent.click(page().getByRole('button', { name: /Agent finishes/ }))
    await waitFor(() => expect(within(dialog).getByLabelText('Status')).toHaveTextContent('Needs input'))
    await expect(within(dialog).getByRole('button', { name: 'Save' })).toBeDisabled()
    // Closing doesn't ask about changes that were never made.
    await userEvent.keyboard('{Escape}')
    await expect(page().queryByRole('dialog', { name: 'Discard changes?' })).toBeNull()
  },
}

/** Edited: an outside change doesn't overwrite what you typed. */
export const KeepsEditsThroughOutsideChanges: Story = {
  play: async () => {
    const dialog = await page().findByRole('dialog', { name: /Save system/ })
    await userEvent.click(within(dialog).getByRole('button', { name: 'Edit Description' }))
    await userEvent.type(within(dialog).getByLabelText('Description'), ' Local JSON only.')
    await userEvent.click(page().getByRole('button', { name: /Agent finishes/ }))
    await expect(within(dialog).getByLabelText('Description')).toHaveValue('Add a save system. Local JSON only.')
    await expect(within(dialog).getByRole('button', { name: 'Save' })).toBeEnabled()
  },
}

/** A footer action gets the live draft, unsaved edits included. */
export const FooterActionGetsDraft: Story = {
  args: { onHandOff: fn() },
  play: async ({ args }) => {
    const dialog = await page().findByRole('dialog', { name: /Save system/ })
    await userEvent.click(within(dialog).getByRole('button', { name: 'Edit Description' }))
    await userEvent.type(within(dialog).getByLabelText('Description'), ' Local JSON only.')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Hand off' }))
    await expect(args.onHandOff).toHaveBeenCalledWith(
      expect.objectContaining({ description: 'Add a save system. Local JSON only.' }),
    )
    await expect(args.onSave).not.toHaveBeenCalled()
  },
}

/** Known tags are offered until used; typing one in any case adds its spelling and tone. */
export const SuggestsTags: Story = {
  args: { tagSuggestions: [{ label: 'Input', tone: 'accent' }, { label: 'Player' }] },
  play: async ({ args }) => {
    const dialog = await page().findByRole('dialog', { name: /Save system/ })
    const tags = within(dialog).getByLabelText('Tags')
    const offered = () => page().queryAllByRole('option').map((o) => o.textContent)
    await userEvent.click(tags)
    await expect(offered()).toEqual(['Input', 'Player'])
    await userEvent.type(tags, 'input{Enter}')
    await expect(within(dialog).getByRole('button', { name: 'Remove Input' })).toBeInTheDocument()
    await userEvent.click(tags)
    await expect(offered()).toEqual(['Player'])
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }))
    await expect(args.onSave).toHaveBeenCalledWith(expect.objectContaining({ tags: [{ label: 'Input', tone: 'accent' }] }))
  },
}

/** Escape closes the suggestion list and leaves the editor open. */
export const EscapeClosesTheListOnly: Story = {
  args: { tagSuggestions: [{ label: 'Input', tone: 'accent' }, { label: 'Player' }] },
  play: async () => {
    const dialog = await page().findByRole('dialog', { name: /Save system/ })
    const tags = within(dialog).getByLabelText('Tags')
    await userEvent.click(tags)
    await expect(await page().findByRole('listbox')).toBeInTheDocument()
    await userEvent.keyboard('{Escape}')
    await expect(page().queryByRole('listbox')).toBeNull()
    await expect(tags).toHaveAttribute('aria-expanded', 'false')
    await expect(page().getByRole('dialog', { name: /Save system/ })).toBeInTheDocument()
  },
}

/** An existing card shows its description as markdown until you choose to edit it. */
export const DescriptionAsMarkdown: Story = {
  play: async () => {
    const dialog = await page().findByRole('dialog', { name: /Save system/ })
    await expect(within(dialog).getByText('Add a save system.')).toBeInTheDocument()
    await expect(within(dialog).queryByRole('textbox', { name: 'Description' })).toBeNull()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Edit Description' }))
    const box = within(dialog).getByRole('textbox', { name: 'Description' })
    await expect(box).toHaveFocus()
    await expect(box).toHaveValue('Add a save system.')
  },
}

/** Edits made in edit mode save with the card. */
export const EditDescriptionAndSave: Story = {
  play: async ({ args }) => {
    const dialog = await page().findByRole('dialog', { name: /Save system/ })
    await userEvent.click(within(dialog).getByRole('button', { name: 'Edit Description' }))
    await userEvent.type(within(dialog).getByLabelText('Description'), '{Enter}{Enter}- Local JSON only')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Done editing Description' }))
    await expect(within(dialog).getByRole('listitem')).toHaveTextContent('Local JSON only')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }))
    await expect(args.onSave).toHaveBeenCalledWith(
      expect.objectContaining({ description: 'Add a save system.\n\n- Local JSON only' }),
    )
  },
}

/** A new card starts with the description as a text box. */
export const NewCard: Story = {
  args: { isNew: true },
  play: async () => {
    const dialog = await page().findByRole('dialog', { name: 'New card' })
    await expect(within(dialog).getByRole('textbox', { name: 'Description' })).toBeInTheDocument()
    await expect(within(dialog).queryByRole('button', { name: 'Edit Description' })).toBeNull()
  },
}

/** No tabs given: no tab bar, the card as it always was. */
export const NoTabs: Story = {
  play: async () => {
    const dialog = await page().findByRole('dialog', { name: /Save system/ })
    await expect(within(dialog).queryByRole('tablist')).toBeNull()
  },
}

/**
 * With tabs: the description lives on the Card tab, the side column and the
 * footer stay on every tab, and edits survive switching.
 */
export const WithTabs: Story = {
  render: (args) => (
    <KanbanCardEditor
      open
      card={initial}
      code="FGT-2"
      columns={columns}
      onSave={args.onSave}
      onClose={() => {}}
      footerActions={<Button>Approve</Button>}
      tabs={[
        { id: 'agent', label: 'Agent', content: <p className="text-sm text-fg-secondary">The agent’s conversation.</p> },
        { id: 'runs', label: 'Runs', count: 2, content: <p className="text-sm text-fg-secondary">Two runs.</p> },
      ]}
    />
  ),
  play: async ({ args }) => {
    const dialog = await page().findByRole('dialog', { name: /Save system/ })
    await expect(within(dialog).getByRole('tab', { name: 'Card' })).toHaveAttribute('aria-selected', 'true')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Edit Description' }))
    await userEvent.type(within(dialog).getByLabelText('Description'), ' Local JSON only.')
    await userEvent.click(within(dialog).getByRole('tab', { name: /Runs/ }))
    await expect(within(dialog).getByText('Two runs.')).toBeVisible()
    await expect(within(dialog).queryByRole('textbox', { name: 'Description' })).toBeNull()
    await expect(within(dialog).getByLabelText('Status')).toBeInTheDocument()
    await expect(within(dialog).getByRole('button', { name: 'Approve' })).toBeInTheDocument()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }))
    await expect(args.onSave).toHaveBeenCalledWith(
      expect.objectContaining({ description: 'Add a save system. Local JSON only.' }),
    )
  },
}
