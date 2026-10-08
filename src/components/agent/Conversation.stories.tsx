import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, fn, userEvent, within } from 'storybook/test'
import type { ThreadEntry } from '../../bindings'
import { Conversation } from './Conversation'

const now = Date.now()
const min = 60_000

const entry = (e: Partial<ThreadEntry> & Pick<ThreadEntry, 'kind' | 'body'>, ago: number): ThreadEntry => ({
  id: `${e.kind}-${ago}`,
  cardId: 'card',
  runId: null,
  report: null,
  createdAt: now - ago * min,
  ...e,
})

const asked = entry(
  {
    kind: 'report',
    body: '',
    report: {
      status: 'needs_input',
      summary: "I haven't written the save system yet: local vs cloud saves changes its whole shape.",
      questions: [
        { question: 'Should saves be local JSON files or cloud saves?', options: ['Local JSON', 'Unity Cloud Save'] },
        { question: 'How many save slots?', options: ['1', '3'] },
      ],
      testingNotes: null,
      followUps: [],
    },
  },
  42,
)

const answered = entry({ kind: 'answer', body: 'Local JSON, 3 slots.' }, 30)

const done = entry(
  {
    kind: 'report',
    body: '',
    report: {
      status: 'complete',
      summary: 'Added `SaveSystem` writing three JSON slots under `persistentDataPath`.',
      questions: [],
      testingNotes: 'Play, save to slot 2, quit, relaunch, load slot 2.',
      followUps: ['No save-file migration yet.'],
    },
  },
  12,
)

const meta = {
  title: 'Agent/Conversation',
  component: Conversation,
  args: { thread: [asked], now },
  decorators: [(Story) => <div className="w-[40rem]"><Story /></div>],
  parameters: { layout: 'padded' },
} satisfies Meta<typeof Conversation>

export default meta
type Story = StoryObj<typeof meta>

export const Empty: Story = { args: { thread: [] } }

/** Needs input: options fill the answer; Ctrl+Enter sends it. */
export const Answering: Story = {
  args: { composer: { mode: 'answer', onSubmit: fn() } },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement)
    await userEvent.click(canvas.getByRole('button', { name: 'Local JSON' }))
    await userEvent.click(canvas.getByRole('button', { name: '3' }))
    const box = canvas.getByLabelText('Your answer')
    await expect(box).toHaveValue('1. Local JSON\n2. 3')
    await userEvent.keyboard('{Control>}{Enter}{/Control}')
    await expect(args.composer!.onSubmit).toHaveBeenCalledWith('1. Local JSON\n2. 3')
    await expect(box).toHaveValue('')
  },
}

export const InReview: Story = {
  args: {
    thread: [asked, answered, done],
    composer: { mode: 'review', onSubmit: fn() },
  },
}

export const History: Story = {
  args: {
    thread: [
      asked,
      answered,
      done,
      entry({ kind: 'review', body: 'Loading slot 3 throws a NullReferenceException.' }, 8),
      entry({ kind: 'system', body: 'Approved and merged into `main`.' }, 1),
    ],
  },
}
