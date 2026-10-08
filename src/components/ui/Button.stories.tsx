import type { Meta, StoryObj } from '@storybook/react-vite'
import { fn } from 'storybook/test'
import { Check, Copy, LogOut, Play, Plus } from 'lucide-react'
import { Button } from './Button'
import { IconButton } from './IconButton'

const meta = {
  title: 'UI/Button',
  component: Button,
  args: { children: 'Button', onClick: fn() },
  argTypes: {
    variant: { control: 'inline-radio', options: ['secondary', 'primary', 'accent', 'danger', 'ghost'] },
    size: { control: 'inline-radio', options: ['sm', 'md', 'lg'] },
    notch: { control: 'inline-radio', options: ['none', 'sm', 'md', 'lg'] },
    icon: { control: false },
  },
} satisfies Meta<typeof Button>

export default meta
type Story = StoryObj<typeof meta>

export const Secondary: Story = { args: {
  icon: Copy,
  children: 'Copy link',
  notch: "sm"
} }
export const Primary: Story = { args: {
  variant: 'primary',
  icon: Play,
  children: 'Start game',
  size: 'lg',
  notch: "sm"
} }
export const Accent: Story = { args: {
  variant: 'accent',
  icon: Check,
  children: "I'm ready",
  size: "lg",
  notch: "sm"
} }
export const Danger: Story = { args: {
  variant: 'danger',
  icon: LogOut,
  children: 'Log out',
  notch: "sm"
} }
export const Ghost: Story = { args: { variant: 'ghost', children: 'Cancel' } }
export const Loading: Story = { args: {
  loading: true,
  children: 'Saving…',
  notch: "sm"
} }
export const Disabled: Story = { args: {
  disabled: true,
  children: 'Unavailable',
  notch: "sm"
} }

export const AllVariants: Story = {
  args: {
    notch: "sm"
  },

  render: () => (
    <div className="flex flex-col gap-4">
      {(['sm', 'md', 'lg'] as const).map((size) => (
        <div key={size} className="flex items-center gap-3">
          <Button size={size}>Secondary</Button>
          <Button size={size} variant="primary">Primary</Button>
          <Button size={size} variant="accent">Accent</Button>
          <Button size={size} variant="danger">Danger</Button>
          <Button size={size} variant="ghost">Ghost</Button>
        </div>
      ))}
    </div>
  )
}

export const Notches: Story = {
  render: () => (
    <div className="flex flex-col gap-4">
      {(['none', 'sm', 'md', 'lg'] as const).map((notch) => (
        <div key={notch} className="flex items-center gap-3">
          <span className="w-12 font-mono text-xs text-fg-faint">{notch}</span>
          <Button notch={notch}>Secondary</Button>
          <Button notch={notch} variant="primary">Primary</Button>
          <Button notch={notch} variant="accent">Accent</Button>
          <Button notch={notch} variant="danger">Danger</Button>
        </div>
      ))}
    </div>
  ),
}

export const IconButtons: Story = {
  render: () => (
    <div className="flex items-center gap-2">
      <IconButton label="Add" icon={Plus} />
      <IconButton label="Copy" icon={Copy} size="sm" />
      <IconButton label="Active" icon={Check} active />
      <IconButton label="Bare" icon={LogOut} variant="bare" />
    </div>
  ),
}
