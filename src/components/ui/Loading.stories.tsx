import type { Meta, StoryObj } from '@storybook/react-vite'
import { Skeleton, Spinner } from './Loading'

const meta = {
  title: 'UI/Loading',
  component: Spinner,
} satisfies Meta<typeof Spinner>

export default meta
type Story = StoryObj<typeof meta>

export const SpinnerOnly: Story = {}
export const SpinnerWithLabel: Story = { args: { label: 'Loading projects…' } }

export const Skeletons: Story = {
  render: () => (
    <div className="grid w-[36rem] grid-cols-3 gap-3">
      {Array.from({ length: 6 }, (_, i) => (
        <Skeleton key={i} className="h-28" />
      ))}
    </div>
  ),
}
