import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, waitFor } from 'storybook/test'
import { AgentGrid } from './AgentGrid'

/*
 * The grid on the Agents screen, in frames the size of its area on real
 * monitors (the window less the app bar and the run list). Wide screens get
 * more agents side by side; past what fits, the grid scrolls.
 */
function Frame({ count, width, height }: { count: number; width: number; height: number }) {
  return (
    <div className="border border-line-strong" style={{ width, height }}>
      <AgentGrid>
        {Array.from({ length: count }, (_, i) => (
          <div key={i} className="flex items-center justify-center border border-line bg-canvas/80 font-mono text-xs text-fg-faint">
            Agent {i + 1}
          </div>
        ))}
      </AgentGrid>
    </div>
  )
}

const meta = {
  title: 'Agent/AgentGrid',
  component: Frame,
  parameters: { layout: 'fullscreen' },
} satisfies Meta<typeof Frame>

export default meta
type Story = StoryObj<typeof meta>

const columns = (canvasElement: HTMLElement, n: number) =>
  waitFor(() => expect(canvasElement.querySelector('[data-columns]')).toHaveAttribute('data-columns', String(n)))

/** 1920 × 1080: four agents two by two. */
export const Widescreen: Story = {
  args: { count: 4, width: 1600, height: 1020 },
  play: ({ canvasElement }) => columns(canvasElement, 2),
}

/** 2560 × 1080 (21:9): the same four side by side, full height. */
export const Ultrawide: Story = {
  args: { count: 4, width: 2240, height: 1020 },
  play: ({ canvasElement }) => columns(canvasElement, 4),
}

/** 2560 × 1080 (21:9): six would be too narrow in one row, so three by two. */
export const UltrawideSix: Story = {
  args: { count: 6, width: 2240, height: 1020 },
  play: ({ canvasElement }) => columns(canvasElement, 3),
}

/** 3440 × 1440 (21:9): eight agents, four by two. */
export const UltrawideEight: Story = {
  args: { count: 8, width: 3120, height: 1380 },
  play: ({ canvasElement }) => columns(canvasElement, 4),
}

/** More than fit: rows keep a readable height and the grid scrolls. */
export const Crowded: Story = {
  args: { count: 12, width: 1600, height: 1020 },
  play: ({ canvasElement }) => columns(canvasElement, 3),
}

export const One: Story = {
  args: { count: 1, width: 2240, height: 1020 },
  play: ({ canvasElement }) => columns(canvasElement, 1),
}
