import { useState } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { Lock, Mail } from 'lucide-react'
import { TextField } from './TextField'
import type { TextFieldProps } from './TextField'

/** Controlled wrapper so the stories are typeable. */
function Controlled(props: Omit<TextFieldProps, 'value' | 'onChange'> & { initial?: string }) {
  const { initial = '', ...rest } = props
  const [value, setValue] = useState(initial)
  return <TextField {...rest} value={value} onChange={setValue} />
}

const meta = {
  title: 'UI/TextField',
  component: Controlled,
  args: { label: 'Display name', placeholder: 'Your name', className: 'w-80' },
  argTypes: { icon: { control: false } },
} satisfies Meta<typeof Controlled>

export default meta
type Story = StoryObj<typeof meta>

export const Default: Story = {}

export const Email: Story = {
  args: { label: 'Email', type: 'email', icon: Mail, placeholder: 'you@example.com' },
}

export const Password: Story = {
  args: {
    label: 'Password',
    type: 'password',
    icon: Lock,
    placeholder: '••••••••',
    initial: 'hunter2',
    labelAccessory: (
      <button type="button" className="text-xs text-fg-muted transition hover:text-fg">
        Forgot?
      </button>
    ),
  },
}

export const WithHint: Story = { args: { hint: 'Shown to other players in lobbies.' } }

export const WithError: Story = {
  args: { label: 'Email', icon: Mail, initial: 'not-an-email', error: 'Enter a valid email address.' },
}

export const Disabled: Story = { args: { disabled: true, initial: 'Locked' } }
