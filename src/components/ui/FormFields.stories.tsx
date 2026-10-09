import { useState } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, userEvent, within } from 'storybook/test'
import { SelectField } from './SelectField'
import { TagInput } from './TagInput'
import type { Tag } from './TagInput'
import { TextAreaField } from './TextAreaField'
import { TextField } from './TextField'

const meta = {
  title: 'UI/Form fields',
  parameters: { layout: 'centered' },
} satisfies Meta

export default meta
type Story = StoryObj

const suggestions: Tag[] = [
  { label: 'Editor', tone: 'accent' },
  { label: 'Blocked', tone: 'danger' },
  { label: 'Needs art', tone: 'warn' },
  { label: 'UI' },
]

function Form({ errors = false }: { errors?: boolean }) {
  const [name, setName] = useState('Ryu')
  const [notes, setNotes] = useState('')
  const [state, setState] = useState('active')
  const [tags, setTags] = useState<Tag[]>([{ label: 'Editor', tone: 'accent' }])
  return (
    <div className="flex w-96 flex-col gap-5">
      <TextField label="Character" value={name} onChange={setName} error={errors ? 'Already exists.' : undefined} />
      <SelectField
        label="Box state"
        value={state}
        onChange={setState}
        hint="Which frames this box is live on."
        options={[
          { value: 'startup', label: 'Startup' },
          { value: 'active', label: 'Active' },
          { value: 'recovery', label: 'Recovery' },
        ]}
      />
      <TextAreaField
        label="Notes"
        value={notes}
        onChange={setNotes}
        placeholder="Grows as you type."
        rows={4}
        error={errors ? 'Required.' : undefined}
      />
      <TagInput
        label="Tags"
        value={tags}
        onChange={setTags}
        suggestions={suggestions}
        hint="Enter or comma to add · Backspace to remove."
      />
    </div>
  )
}

export const AllFields: Story = { render: () => <Form /> }
export const WithErrors: Story = { render: () => <Form errors /> }

const options = () => within(document.body).queryAllByRole('option').map((o) => o.textContent)

/** Focusing the field lists the unused tags as badges; the card's own tag isn't offered. */
export const TagsOpenList: Story = {
  render: () => <Form />,
  play: async () => {
    const tags = within(document.body).getByRole('combobox', { name: 'Tags' })
    await userEvent.click(tags)
    await expect(await within(document.body).findByRole('listbox')).toBeInTheDocument()
    await expect(tags).toHaveAttribute('aria-expanded', 'true')
    await expect(options()).toEqual(['Blocked', 'Needs art', 'UI'])
  },
}

/** Typing narrows the list, ignoring case. */
export const TagsFilter: Story = {
  render: () => <Form />,
  play: async () => {
    const tags = within(document.body).getByRole('combobox', { name: 'Tags' })
    await userEvent.type(tags, 'NE')
    await expect(options()).toEqual(['Needs art'])
    await userEvent.clear(tags)
    await userEvent.type(tags, 'zzz')
    await expect(within(document.body).queryByRole('listbox')).toBeNull()
  },
}

/** Down arrows highlight an option and Enter adds it with its tone. */
export const TagsKeyboardPick: Story = {
  render: () => <Form />,
  play: async () => {
    const body = within(document.body)
    const tags = body.getByRole('combobox', { name: 'Tags' })
    await userEvent.click(tags)
    await userEvent.keyboard('{ArrowDown}{ArrowDown}')
    await expect(body.getByRole('option', { name: 'Needs art' })).toHaveAttribute('aria-selected', 'true')
    await expect(tags).toHaveAttribute('aria-activedescendant', body.getByRole('option', { name: 'Needs art' }).id)
    await userEvent.keyboard('{ArrowUp}{ArrowUp}{Enter}')
    await expect(body.getByRole('button', { name: 'Remove Blocked' })).toBeInTheDocument()
    await expect(body.queryByRole('listbox')).toBeNull()
    await expect(tags).toHaveValue('')
  },
}

/** Clicking an option adds it and focus stays in the input. */
export const TagsClickPick: Story = {
  render: () => <Form />,
  play: async () => {
    const body = within(document.body)
    const tags = body.getByRole('combobox', { name: 'Tags' })
    await userEvent.click(tags)
    await userEvent.click(await body.findByRole('option', { name: 'UI' }))
    await expect(body.getByRole('button', { name: 'Remove UI' })).toBeInTheDocument()
    await expect(tags).toHaveFocus()
  },
}

/** Escape closes the list, keeps the typed text, and a keystroke opens it again. */
export const TagsEscape: Story = {
  render: () => <Form />,
  play: async () => {
    const body = within(document.body)
    const tags = body.getByRole('combobox', { name: 'Tags' })
    await userEvent.type(tags, 'bl')
    await expect(options()).toEqual(['Blocked'])
    await userEvent.keyboard('{Escape}')
    await expect(body.queryByRole('listbox')).toBeNull()
    await expect(tags).toHaveValue('bl')
    await userEvent.keyboard('o')
    await expect(options()).toEqual(['Blocked'])
  },
}
