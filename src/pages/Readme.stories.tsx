import type { Meta, StoryObj } from '@storybook/react-vite'
import type { TranscriptItem } from '../bindings'
import completeJson from '../fixtures/transcripts/complete.json'
import { AppStory } from '../mocks/AppStory'
import { seedDemo, seedReview } from '../mocks/backend'
import type { MockBackend } from '../mocks/backend'

/*
 * Still screens for the README, over the demo backend. No play functions:
 * scripts/screenshots.mjs captures them as they first render.
 */
const meta = {
  title: 'Readme',
  component: AppStory,
  tags: ['!test'],
  parameters: { layout: 'fullscreen' },
} satisfies Meta<typeof AppStory>

export default meta
type Story = StoryObj<typeof meta>

function seedBusy(b: MockBackend) {
  seedDemo(b)
  const steps = (completeJson as TranscriptItem[]).filter((i) => i.type !== 'finished')
  for (const id of ['c2', 'c3', 'c7']) {
    const run = b.startRun(b.cards.find((c) => c.id === id)!, 'initial')
    steps.forEach((i) => b.appendEvent(run.id, i))
  }
}

export const Board: Story = { args: { path: '/projects/fighter' } }
export const Projects: Story = { args: { path: '/' } }
export const AgentsGrid: Story = { args: { path: '/agents?view=grid', seed: seedBusy } }
export const AgentsList: Story = { args: { path: '/agents', seed: seedBusy } }
export const CardReview: Story = {
  args: {
    path: '/projects/fighter?card=c6',
    seed: (b) => {
      seedDemo(b)
      seedReview(b, 'c6')
    },
  },
}
export const CardNeedsInput: Story = { args: { path: '/projects/fighter?card=c5' } }
export const Inbox: Story = { args: { path: '/inbox' } }
export const Usage: Story = { args: { path: '/usage' } }
