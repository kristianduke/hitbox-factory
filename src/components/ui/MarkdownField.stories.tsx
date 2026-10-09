import { useState } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, fn, userEvent, within } from 'storybook/test'
import { MarkdownField } from './MarkdownField'

/** Holds the text, the way an editor's draft does. */
function Harness({
  value: initial,
  onChange,
  ...rest
}: Omit<React.ComponentProps<typeof MarkdownField>, 'onChange'> & { onChange?: (v: string) => void }) {
  const [value, setValue] = useState(initial)
  return (
    <MarkdownField
      {...rest}
      value={value}
      onChange={(v) => {
        setValue(v)
        onChange?.(v)
      }}
    />
  )
}

const meta = {
  title: 'UI/MarkdownField',
  component: Harness,
  args: {
    label: 'Prompt',
    placeholder: 'What should the agent build?',
    empty: 'No prompt',
    className: 'w-[36rem]',
    onChange: fn(),
    value: `Add a dash on **Shift** with an 8-frame i-frame window.

- New \`DashAbility\` component on the player prefab
- Cooldown is \`0.5s\`, exposed in the inspector

See [the frame data doc](https://example.com).`,
  },
  parameters: { layout: 'centered' },
} satisfies Meta<typeof Harness>

export default meta
type Story = StoryObj<typeof meta>

/** Rendered markdown with an Edit button. */
export const View: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(canvas.getByText('DashAbility')).toBeInTheDocument()
    await expect(canvas.queryByRole('textbox')).toBeNull()
  },
}

/** Starts as a text box, as on a new card. */
export const Editing: Story = { args: { editing: true } }

/** No text: a muted placeholder, still editable. */
export const Empty: Story = {
  args: { value: '' },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(canvas.getByText('No prompt')).toBeInTheDocument()
    await expect(canvas.getByRole('button', { name: 'Edit Prompt' })).toBeInTheDocument()
  },
}

/** Edit opens the text box focused with the text; Done shows the edit rendered. */
export const EditThenDone: Story = {
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement)
    await userEvent.click(canvas.getByRole('button', { name: 'Edit Prompt' }))
    const box = canvas.getByLabelText('Prompt')
    await expect(box).toHaveFocus()
    await expect(box).toHaveValue(args.value)
    await userEvent.type(box, '{Enter}{Enter}## Tuning')
    await expect(args.onChange).toHaveBeenLastCalledWith(`${args.value}\n\n## Tuning`)
    await userEvent.click(canvas.getByRole('button', { name: 'Done editing Prompt' }))
    await expect(canvas.queryByRole('textbox')).toBeNull()
    await expect(canvas.getByRole('heading', { name: 'Tuning' })).toBeInTheDocument()
  },
}
