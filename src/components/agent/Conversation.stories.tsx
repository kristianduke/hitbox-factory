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
    await expect(canvas.getByText('Questions')).toBeInTheDocument()
    await expect(canvas.getByLabelText('Your answer')).toHaveAttribute('placeholder', 'Answer the agent’s questions.')
    await userEvent.click(canvas.getByRole('button', { name: 'Local JSON' }))
    await userEvent.click(canvas.getByRole('button', { name: '3' }))
    const box = canvas.getByLabelText('Your answer')
    await expect(box).toHaveValue('1. Local JSON\n2. 3')
    await userEvent.keyboard('{Control>}{Enter}{/Control}')
    await expect(args.composer!.onSubmit).toHaveBeenCalledWith('1. Local JSON\n2. 3')
    await expect(box).toHaveValue('')
  },
}

const stopped = entry(
  { kind: 'system', body: "The run ended without finishing: it reached the card's budget (Reached maximum budget ($0.50))" },
  5,
)

/**
 * Needs input after a run that ended early: the reason sits above the box,
 * older entries fold away, and the box offers to resume, not to answer.
 */
export const Resuming: Story = {
  args: { thread: [asked, answered, stopped], composer: { mode: 'answer', onSubmit: fn() } },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement)
    const why = canvas.getByRole('region', { name: 'Why it stopped' })
    await expect(within(why).getByText(/reached the card's budget/)).toBeInTheDocument()
    // The old questions were answered already: folded away, not asked again.
    await expect(canvas.queryByText('Questions')).toBeNull()
    await expect(canvas.queryByLabelText('Your answer')).toBeNull()
    const box = canvas.getByLabelText('Your message')
    await expect(box).toHaveAttribute('placeholder', 'Resume with a message.')
    await userEvent.type(box, 'Keep going, budget raised.')
    await userEvent.click(canvas.getByRole('button', { name: 'Resume' }))
    await expect(args.composer!.onSubmit).toHaveBeenCalledWith('Keep going, budget raised.')

    await userEvent.click(canvas.getByRole('button', { name: '2 earlier' }))
    await expect(canvas.getByText('Local JSON, 3 slots.')).toBeInTheDocument()
  },
}

/** Asked again after an earlier round: the latest questions sit by the box, the rest fold away. */
export const AskingAgain: Story = {
  args: {
    thread: [
      entry({ kind: 'system', body: 'You stopped the agent.' }, 60),
      entry({ kind: 'answer', body: 'Try again, smaller this time.' }, 50),
      asked,
    ],
    composer: { mode: 'answer', onSubmit: fn() },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(canvas.getByText('Questions')).toBeInTheDocument()
    await expect(canvas.queryByText('You stopped the agent.')).toBeNull()
    await expect(canvas.getByRole('button', { name: '2 earlier' })).toBeInTheDocument()
    await expect(canvas.getByRole('button', { name: 'Answer & resume' })).toBeInTheDocument()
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
