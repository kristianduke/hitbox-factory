import { useState } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, fn, userEvent, waitFor, within } from 'storybook/test'
import { Button } from '../ui/Button'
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
function Harness({ onSave }: { onSave: (d: KanbanCardDraft) => void }) {
  const [card, setCard] = useState(initial)
  return (
    <>
      <Button onClick={() => setCard((c) => ({ ...c, columnId: 'needs_input' }))}>Agent finishes (outside change)</Button>
      <KanbanCardEditor open card={card} code="FGT-2" columns={columns} onSave={onSave} onClose={() => {}} />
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
    await userEvent.type(within(dialog).getByLabelText('Description'), ' Local JSON only.')
    await userEvent.click(page().getByRole('button', { name: /Agent finishes/ }))
    await expect(within(dialog).getByLabelText('Description')).toHaveValue('Add a save system. Local JSON only.')
    await expect(within(dialog).getByRole('button', { name: 'Save' })).toBeEnabled()
  },
}
