import type { Meta, StoryObj } from '@storybook/react-vite'
import { FactoryLogo } from './FactoryLogo'

const meta = {
  title: 'Brand/FactoryLogo',
  component: FactoryLogo,
  args: { className: 'h-24 w-24 text-fg' },
} satisfies Meta<typeof FactoryLogo>

export default meta
type Story = StoryObj<typeof meta>

export const Default: Story = {}

/** Sizes it's used at: the app bar's 24px, and larger. Two on one page, each with its own mask. */
export const Sizes: Story = {
  render: () => (
    <div className="flex items-end gap-6 text-fg">
      <FactoryLogo className="h-6 w-6" />
      <FactoryLogo className="h-12 w-12" />
      <FactoryLogo className="h-24 w-24 text-accent" />
    </div>
  ),
}
