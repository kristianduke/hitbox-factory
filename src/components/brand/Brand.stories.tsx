import type { Meta, StoryObj } from '@storybook/react-vite'
import { GridBackground } from './GridBackground'
import { HitboxLogo } from './HitboxLogo'

const meta = {
  title: 'Brand/HitboxLogo',
  component: HitboxLogo,
  args: { className: 'h-16 w-16 text-fg' },
} satisfies Meta<typeof HitboxLogo>

export default meta
type Story = StoryObj<typeof meta>

/** The mark takes `currentColor`, so it follows the text colour of whatever holds it. */
export const Default: Story = {}

export const Sizes: Story = {
  render: () => (
    <div className="flex items-center gap-6 text-fg">
      <HitboxLogo className="h-6 w-6" />
      <HitboxLogo className="h-12 w-12" />
      <HitboxLogo className="h-24 w-24 text-accent" />
    </div>
  ),
}

export const OnGrid: Story = {
  parameters: { layout: 'fullscreen' },
  render: () => (
    <div className="relative flex h-96 items-center justify-center">
      <GridBackground />
      <div className="relative flex items-center gap-3">
        <HitboxLogo className="h-10 w-10 text-fg" />
        <span className="heading text-2xl text-fg">Factory</span>
      </div>
    </div>
  ),
}
