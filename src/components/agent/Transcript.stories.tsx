import { useEffect, useState } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, userEvent, within } from 'storybook/test'
import type { TranscriptItem } from '../../bindings'
import budgetJson from '../../fixtures/transcripts/budget_exceeded.json'
import completeJson from '../../fixtures/transcripts/complete.json'
import crashedJson from '../../fixtures/transcripts/crashed.json'
import needsInputJson from '../../fixtures/transcripts/needs_input.json'
import { Transcript } from './Transcript'

/*
 * Every transcript here is a real Claude Code run, recorded and then parsed
 * by the app's own Rust parser (src-tauri/tests/fixtures_export.rs), so
 * these stories show exactly what the app shows.
 */
const prompt: TranscriptItem = {
  type: 'user_message',
  text: '# Card FGT-1: Hello file\n\n## Task\n\nCreate a file hello.txt containing the single word hi.',
}
const complete = [prompt, ...(completeJson as TranscriptItem[])]
const needsInput = [prompt, ...(needsInputJson as TranscriptItem[])]
const budget = [prompt, ...(budgetJson as TranscriptItem[])]
const crashed = [prompt, ...(crashedJson as TranscriptItem[])]

/** Fake times for plain fixture items: a few seconds apart, ending now. */
const timed = (items: TranscriptItem[], step = 4000) => {
  const start = Date.now() - items.length * step
  return items.map((_, i) => start + i * step)
}

const meta = {
  title: 'Agent/Transcript',
  component: Transcript,
  args: { items: complete, times: timed(complete), className: 'w-[44rem]' },
  parameters: { layout: 'padded' },
} satisfies Meta<typeof Transcript>

export default meta
type Story = StoryObj<typeof meta>

export const Complete: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(canvas.getByText('Work complete')).toBeInTheDocument()
    // A tool row opens to show its input and result.
    await userEvent.click(canvas.getByRole('button', { name: /Write hello\.txt/ }))
    await expect(canvas.getByText('Input')).toBeInTheDocument()
    await expect(canvas.getByText(/File created successfully/)).toBeInTheDocument()
  },
}

export const NeedsInput: Story = {
  args: { items: needsInput, times: timed(needsInput) },
  play: async ({ canvasElement }) => {
    await expect(within(canvasElement).getByText('Stopped with questions')).toBeInTheDocument()
  },
}

export const BudgetExceeded: Story = {
  args: { items: budget, times: timed(budget) },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(canvas.getByText('Run failed')).toBeInTheDocument()
    await expect(canvas.getByText(/Reached maximum budget/)).toBeInTheDocument()
  },
}

export const Crashed: Story = {
  args: {
    items: [
      ...crashed,
      { type: 'notice', isError: true, text: 'Claude Code exited with code 1:\n\nAPI Error: 529 Overloaded' },
    ],
  },
}

const midRun: TranscriptItem[] = [
  ...complete.slice(0, 4),
  { type: 'user_message', text: 'Also put the word FILES before the number.' },
  ...complete.slice(4),
]

export const WithMessageMidRun: Story = {
  args: { items: midRun, times: timed(midRun) },
}

/** A run that crosses midnight gets a date line where the day changes. */
export const AcrossDays: Story = {
  args: {
    items: complete,
    times: timed(complete, 3 * 3600_000).map((t) => t - 24 * 3600_000),
  },
}

/** Replays the complete run one step every 700ms, as a live run arrives. */
function Replay() {
  const [n, setN] = useState(1)
  useEffect(() => {
    if (n >= complete.length) return
    const t = setTimeout(() => setN((x) => x + 1), 700)
    return () => clearTimeout(t)
  }, [n])
  const done = n >= complete.length
  // Stamp each step as it arrives.
  const [times, setTimes] = useState<number[]>([Date.now()])
  useEffect(() => setTimes((t) => (t.length < n ? [...t, Date.now()] : t)), [n])
  return (
    <div className="h-[28rem] w-[44rem] overflow-y-auto border border-line p-3">
      <Transcript items={complete.slice(0, n)} times={times.slice(0, n)} live={!done} />
    </div>
  )
}

export const Live: Story = { render: () => <Replay /> }
