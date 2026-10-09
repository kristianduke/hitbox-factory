import type { Meta, StoryObj } from '@storybook/react-vite'
import { AlignLeft, HelpCircle, LoaderCircle } from 'lucide-react'
import { expect, within } from 'storybook/test'
import { KanbanCard } from './KanbanCard'

const meta = {
  title: 'Kanban/KanbanCard',
  component: KanbanCard,
  args: {
    code: 'HB-104',
    title: 'Hurtbox editor',
    description: 'Drag handles on each box, snapping to whole pixels.',
    tags: [{ label: 'Editor', tone: 'accent' }, { label: 'UI' }],
    assignee: { name: 'Kai' },
    className: 'w-68',
  },
} satisfies Meta<typeof KanbanCard>

export default meta
type Story = StoryObj<typeof meta>

/** The board's status mark: icon and word in the tone colour, no chip. */
const working = (
  <span className="inline-flex items-center gap-1 text-[10px] font-medium text-accent">
    <LoaderCircle size={11} className="animate-spin" />
    working
  </span>
)

const longTitle = 'Hurtbox editor with drag handles, pixel snapping and undo for every box'

/** No line of title text may sit under the corner. */
async function expectTitleClear(canvasElement: HTMLElement, title: string) {
  const corner = within(canvasElement).getByText(/working|needs you/).getBoundingClientRect()
  const range = document.createRange()
  range.selectNodeContents(within(canvasElement).getByText(title))
  for (const line of range.getClientRects()) {
    const overlaps =
      line.left < corner.right && line.right > corner.left && line.top < corner.bottom && line.bottom > corner.top
    await expect(overlaps).toBe(false)
  }
}

export const Default: Story = {}

/** Compact: no description text; a small icon in the footer says there is one. */
export const Compact: Story = {
  args: {
    description: undefined,
    footer: (
      <span className="flex items-center text-fg-faint" title="Has a description">
        <AlignLeft size={11} strokeWidth={1.75} aria-label="Has a description" />
      </span>
    ),
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(canvas.getByTitle('Has a description')).toBeInTheDocument()
    await expect(canvas.queryByText(/Drag handles/)).toBeNull()
  },
}
export const Minimal: Story = { args: { code: undefined, description: undefined, tags: [], assignee: undefined } }
export const Warning: Story = { args: { tags: [{ label: 'Blocked', tone: 'danger' }, { label: 'Needs art', tone: 'warn' }] } }

/** A status in the corner, level with the code; a long title wraps around it. */
export const WithCorner: Story = {
  args: { title: longTitle, corner: working },
  play: async ({ canvasElement }) => expectTitleClear(canvasElement, longTitle),
}

/** No code: the corner sits beside the title, which still wraps clear of it. */
export const CornerWithoutCode: Story = {
  args: {
    code: undefined,
    title: longTitle,
    corner: (
      <span className="inline-flex items-center gap-1 text-[10px] font-medium text-warn">
        <HelpCircle size={11} />
        needs you
      </span>
    ),
  },
  play: async ({ canvasElement }) => expectTitleClear(canvasElement, longTitle),
}
