import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, within } from 'storybook/test'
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

/** Content taller than the box scrolls over the grid, which never ends. */
export const OnScrollingPage: Story = {
  parameters: { layout: 'fullscreen' },
  render: () => (
    <div className="relative h-96" data-testid="frame">
      <GridBackground />
      <div className="relative h-full overflow-y-auto" data-testid="scroller">
        <div className="space-y-6 p-6 text-fg">
          {Array.from({ length: 30 }, (_, i) => (
            <p key={i} className="heading text-xl">
              Row {i + 1}
            </p>
          ))}
        </div>
      </div>
    </div>
  ),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const frame = c.getByTestId('frame')
    const scroller = c.getByTestId('scroller')
    const grid = frame.querySelector('svg') as SVGElement
    await expect(scroller.scrollHeight).toBeGreaterThan(scroller.clientHeight)
    scroller.scrollTop = scroller.scrollHeight
    // Scrolled to the very end, the grid still fills the whole box.
    await expect(grid.getBoundingClientRect().top).toBeLessThanOrEqual(frame.getBoundingClientRect().top)
    await expect(grid.getBoundingClientRect().bottom).toBeGreaterThanOrEqual(frame.getBoundingClientRect().bottom)
  },
}
