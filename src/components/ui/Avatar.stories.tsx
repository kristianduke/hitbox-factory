import type { Meta, StoryObj } from '@storybook/react-vite'
import { Avatar } from './Avatar'

const meta = {
  title: 'UI/Avatar',
  component: Avatar,
  args: { name: 'Kai', size: 'md' },
  argTypes: { size: { control: 'inline-radio', options: ['sm', 'md', 'lg'] } },
} satisfies Meta<typeof Avatar>

export default meta
type Story = StoryObj<typeof meta>

export const Initials: Story = {}
export const BrokenImage: Story = { args: { src: 'https://invalid.example/photo.png' } }

export const Sizes: Story = {
  render: () => (
    <div className="flex items-center gap-3">
      <Avatar name="Sam" size="sm" />
      <Avatar name="Sam" size="md" />
      <Avatar name="Sam" size="lg" />
    </div>
  ),
}
