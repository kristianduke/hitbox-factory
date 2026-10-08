import type { Meta, StoryObj } from '@storybook/react-vite'
import { GridBackground } from '../brand/GridBackground'
import { Badge } from './Badge'
import { Button } from './Button'
import { Card } from './Card'

const meta = {
  title: 'UI/Card',
  component: Card,
  args: {
    title: 'Profile',
    description: 'How you appear across Hitbox Apps.',
    className: 'w-[28rem]',
    children: <p className="text-sm text-fg-secondary">Card content sits here.</p>,
  },
  argTypes: { surface: { control: 'inline-radio', options: ['card', 'glass'] } },
  // Cards are translucent; show them on the grid they'd normally sit over.
  decorators: [
    (Story) => (
      <div className="relative p-12">
        <GridBackground />
        <div className="relative">
          <Story />
        </div>
      </div>
    ),
  ],
} satisfies Meta<typeof Card>

export default meta
type Story = StoryObj<typeof meta>

export const Default: Story = {}

export const WithActions: Story = {
  args: {
    title: 'Connections',
    description: 'Accounts linked to your profile.',
    actions: <Badge tone="accent">Connected</Badge>,
    children: (
      <div className="flex justify-end gap-2">
        <Button variant="danger">Disconnect</Button>
        <Button variant="primary">Save</Button>
      </div>
    ),
  },
}

export const Glass: Story = { args: { surface: 'glass', title: 'Sign in' } }

export const Bare: Story = { args: { title: undefined, description: undefined } }
