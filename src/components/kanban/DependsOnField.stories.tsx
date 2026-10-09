import { useState } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, fn, userEvent, waitFor, within } from 'storybook/test'
import { DependsOnField } from './DependsOnField'
import type { DependencyOption } from './DependsOnField'

const options: DependencyOption[] = [
  { id: 'c1', code: 'FGT-1', title: 'Walk and run', status: 'Done', done: true },
  { id: 'c2', code: 'FGT-2', title: 'Jump with coyote time', status: 'Queued', done: false },
  { id: 'c4', code: 'FGT-4', title: 'Pause menu', status: 'Running', done: false },
  // Already waits on this card: picking it would make a loop.
  { id: 'c7', code: 'FGT-7', title: 'Main menu', status: 'Backlog', done: false, loops: true },
]

function Controlled({ initial, onChange, options }: { initial: string[]; onChange: (ids: string[]) => void; options: DependencyOption[] }) {
  const [value, setValue] = useState(initial)
  return (
    <div className="w-64">
      <DependsOnField
        value={value}
        onChange={(ids) => {
          setValue(ids)
          onChange(ids)
        }}
        options={options}
        hint="Starts once these are done."
      />
    </div>
  )
}

const meta = {
  title: 'Kanban/DependsOnField',
  component: Controlled,
  args: { initial: ['c1', 'c2'], onChange: fn(), options },
  parameters: { layout: 'centered' },
} satisfies Meta<typeof Controlled>

export default meta
type Story = StoryObj<typeof meta>

const page = () => within(document.body)

export const Default: Story = {}
export const Empty: Story = { args: { initial: [] } }
export const NothingToAdd: Story = { args: { initial: ['c1', 'c2', 'c4'] } }

/** Picked cards aren't offered again, nor is one that would loop; picking adds, the X removes. */
export const AddAndRemove: Story = {
  play: async ({ args, canvasElement }) => {
    const canvas = within(canvasElement)
    await userEvent.click(canvas.getByLabelText('Depends on'))
    const list = await page().findByRole('listbox')
    const offered = within(list).getAllByRole('option').map((o) => o.textContent)
    await expect(offered).toEqual([expect.stringContaining('FGT-4 Pause menu')])
    await userEvent.click(within(list).getByRole('option', { name: /FGT-4/ }))
    await expect(args.onChange).toHaveBeenLastCalledWith(['c1', 'c2', 'c4'])
    await waitFor(() => expect(canvas.getByLabelText('Depends on')).toHaveTextContent('No cards to add'))

    await userEvent.click(canvas.getByRole('button', { name: 'Remove FGT-2' }))
    await expect(args.onChange).toHaveBeenLastCalledWith(['c1', 'c4'])
    await expect(canvas.queryByText('Jump with coyote time')).toBeNull()
  },
}
