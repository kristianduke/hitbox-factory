import { useState } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import { Avatar } from './Avatar'
import { Select } from './Select'
import type { SelectOption } from './Select'
import { SelectField } from './SelectField'

const states: SelectOption[] = [
  { value: 'startup', label: 'Startup', description: 'Before the hitbox is live' },
  { value: 'active', label: 'Active', description: 'Can hit' },
  { value: 'recovery', label: 'Recovery', description: 'After the hit window' },
  { value: 'armor', label: 'Armor', description: 'Coming soon', disabled: true },
]

const people: SelectOption[] = ['Ari', 'Kai', 'Sam', 'Rin', 'Theo'].map((name) => ({
  value: name,
  label: name,
  leading: <Avatar name={name} size="xs" />,
}))

function Controlled({ options, initial = '', placeholder }: { options: SelectOption[]; initial?: string; placeholder?: string }) {
  const [value, setValue] = useState(initial)
  return (
    <div className="w-64">
      <Select value={value} onChange={setValue} options={options} placeholder={placeholder} aria-label="Example" />
    </div>
  )
}

const meta = {
  title: 'UI/Select',
  component: Controlled,
  args: { options: states, initial: 'active' },
  parameters: { layout: 'centered' },
} satisfies Meta<typeof Controlled>

export default meta
type Story = StoryObj<typeof meta>

export const Default: Story = {}
export const Placeholder: Story = { args: { initial: '', placeholder: 'Pick a state' } }
export const WithAvatars: Story = { args: { options: people, initial: 'Kai' } }

/** Click opens; the list is portalled, so query the page; a click picks. */
export const Interaction: Story = {
  play: async ({ canvasElement }) => {
    const button = within(canvasElement).getByRole('combobox')
    await userEvent.click(button)
    const list = await within(document.body).findByRole('listbox')
    await expect(within(list).getByRole('option', { name: /Armor/ })).toHaveAttribute('aria-disabled', 'true')

    await userEvent.click(within(list).getByRole('option', { name: /Recovery/ }))
    await waitFor(() => expect(within(document.body).queryByRole('listbox')).toBeNull())
    await expect(button).toHaveTextContent('Recovery')
    await expect(button).toHaveFocus()
  },
}

/** ↓ opens on the current value, ↓ moves (skipping disabled), End jumps, Enter picks; typing jumps by label. */
export const Keyboard: Story = {
  play: async ({ canvasElement }) => {
    const button = within(canvasElement).getByRole('combobox')
    button.focus()
    await userEvent.keyboard('{ArrowDown}{ArrowDown}{Enter}')
    await expect(button).toHaveTextContent('Recovery')

    await userEvent.keyboard('{ArrowDown}{End}{Enter}')
    await expect(button).toHaveTextContent('Recovery') // Armor is disabled; End stops at the last enabled.

    await userEvent.keyboard('s')
    await userEvent.keyboard('{Enter}')
    await expect(button).toHaveTextContent('Startup')
  },
}

/** Near the bottom of the window, the list opens upward. */
export const FlipsUp: Story = {
  parameters: { layout: 'fullscreen' },
  render: () => {
    const [value, setValue] = useState('Kai')
    return (
      <div className="flex h-dvh items-end p-6">
        <SelectField label="Assignee" value={value} onChange={setValue} options={people} className="w-64" />
      </div>
    )
  },
}
