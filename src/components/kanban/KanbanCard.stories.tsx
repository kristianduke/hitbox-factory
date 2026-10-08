import type { Meta, StoryObj } from '@storybook/react-vite'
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

export const Default: Story = {}
export const Minimal: Story = { args: { code: undefined, description: undefined, tags: [], assignee: undefined } }
export const Warning: Story = { args: { tags: [{ label: 'Blocked', tone: 'danger' }, { label: 'Needs art', tone: 'warn' }] } }
