import type { Meta, StoryObj } from '@storybook/react-vite'
import { Crown, VolumeX } from 'lucide-react'
import { Badge, StatusDot } from './Badge'

const meta = {
  title: 'UI/Badge',
  component: Badge,
  args: { children: 'Connected', tone: 'accent' },
  argTypes: {
    tone: { control: 'inline-radio', options: ['neutral', 'accent', 'warn', 'danger'] },
    icon: { control: false },
  },
} satisfies Meta<typeof Badge>

export default meta
type Story = StoryObj<typeof meta>

export const Default: Story = {}

export const Tones: Story = {
  render: () => (
    <div className="flex items-center gap-2">
      <Badge>Soon</Badge>
      <Badge tone="accent">Ready</Badge>
      <Badge tone="warn" icon={VolumeX}>No audio</Badge>
      <Badge tone="danger">Error</Badge>
      <Badge tone="warn" icon={Crown}>Host</Badge>
    </div>
  ),
}

export const StatusDots: Story = {
  render: () => (
    <div className="flex items-center gap-4 text-sm text-fg-secondary">
      <span className="flex items-center gap-2"><StatusDot tone="accent" /> Online</span>
      <span className="flex items-center gap-2"><StatusDot tone="warn" /> Away</span>
      <span className="flex items-center gap-2"><StatusDot tone="danger" /> Offline</span>
      <span className="flex items-center gap-2"><StatusDot tone="neutral" /> Unknown</span>
    </div>
  ),
}
