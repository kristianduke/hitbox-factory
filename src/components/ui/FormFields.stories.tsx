import { useState } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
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
