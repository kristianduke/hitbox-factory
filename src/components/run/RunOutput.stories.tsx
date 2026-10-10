import { useEffect, useState } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, fn, userEvent, waitFor, within } from 'storybook/test'
import type { OutputLine, ProfileRun, StepRun } from '../../bindings'
import { RunOutput } from './RunOutput'

const meta = {
  title: 'Run/Output',
  parameters: { layout: 'padded' },
} satisfies Meta

export default meta
type Story = StoryObj

const run = (r: Partial<ProfileRun> = {}): ProfileRun => ({
  id: 'prun-1',
  profileId: 'web',
  profileName: 'Web preview',
  projectId: 'fighter',
  cardId: 'c6',
  cardCode: 'FGT-6',
  port: 5174,
  url: 'http://localhost:5174',
  ready: true,
  status: 'running',
  steps: [{ step: { kind: 'command', name: 'run', command: 'npm run dev -- --port $PORT' }, status: 'running', exitCode: null, result: null, costUsd: null }],
  exitCode: null,
  error: null,
  startedAt: Date.now() - 60_000,
  endedAt: null,
  ...r,
})

const script: [OutputLine['stream'], string][] = [
  ['system', 'Copied web/.env.local from the main folder.'],
  ['system', 'Setup: npm install'],
  ['stderr', 'npm warn deprecated inflight@1.0.6: This module is not supported'],
  ['stdout', 'added 312 packages, and audited 313 packages in 4s'],
  ['system', 'npm run dev -- --port 5174  (port 5174)'],
  ['stdout', '> fighter-web@0.1.0 dev'],
  ['stdout', '> vite --port 5174'],
  ['stdout', ''],
  ['stdout', 'VITE v6.2.0  ready in 312 ms'],
  ['stdout', '➜  Local:   http://localhost:5174/'],
]
// Setup's lines, then the one step's.
const lines = (n = script.length): OutputLine[] =>
  script.slice(0, n).map(([stream, text], seq) => ({ seq, stream, text, step: seq < 4 ? null : 0 }))

/**
 * Lines arriving one by one, as `profile-output` events would deliver them,
 * with the run moving from setup to starting to ready on the way.
 */
function LiveOutput({ onStop, onOpenUrl }: { onStop: () => void; onOpenUrl: (url: string) => void }) {
  const [count, setCount] = useState(0)
  const [stopped, setStopped] = useState(false)
  useEffect(() => {
    if (stopped || count >= script.length) return
    const t = setTimeout(() => setCount((c) => c + 1), 250)
    return () => clearTimeout(t)
  }, [count, stopped])
  const shown = lines(count)
  const status = stopped ? 'stopped' : count < 4 ? 'setting_up' : 'running'
  return (
    <RunOutput
      className="w-[40rem]"
      run={run({ status, ready: count >= script.length, endedAt: stopped ? Date.now() : null })}
      lines={stopped ? [...shown, { seq: shown.length, stream: 'system', text: 'Stopped.', step: 0 }] : shown}
      onStop={() => {
        setStopped(true)
        onStop()
      }}
      onOpenUrl={onOpenUrl}
      onRunAgain={() => {
        setStopped(false)
        setCount(0)
      }}
    />
  )
}

export const Live: StoryObj<{ onStop: () => void; onOpenUrl: (url: string) => void }> = {
  args: { onStop: fn(), onOpenUrl: fn() },
  render: (args) => <LiveOutput {...args} />,
  play: async ({ canvasElement, args }) => {
    const c = within(canvasElement)
    await expect(c.getByText('Setting up')).toBeInTheDocument()
    await expect(await c.findByText(/ready in 312 ms/, {}, { timeout: 5000 })).toBeInTheDocument()
    await waitFor(() => expect(c.getByText('Running')).toBeInTheDocument())
    await userEvent.click(c.getByRole('button', { name: 'Open' }))
    await expect(args.onOpenUrl).toHaveBeenCalledWith('http://localhost:5174')
    await userEvent.click(c.getByRole('button', { name: 'Stop' }))
    await expect(args.onStop).toHaveBeenCalled()
    await expect(await c.findByRole('button', { name: 'Run again' })).toBeInTheDocument()
  },
}

export const Starting: Story = {
  render: () => <RunOutput className="w-[40rem]" run={run({ ready: false })} lines={lines(7)} onStop={fn()} onOpenUrl={fn()} />,
}

export const WaitingForOutput: Story = {
  render: () => <RunOutput className="w-[40rem]" run={run({ ready: false, url: null })} lines={[]} onStop={fn()} />,
}

export const Exited: Story = {
  render: () => (
    <RunOutput
      className="w-[40rem]"
      run={run({ profileName: 'Edit mode tests', url: null, status: 'exited', exitCode: 0, endedAt: Date.now() })}
      lines={[
        { seq: 0, stream: 'system', text: 'dotnet test  (port 5175)', step: 0 },
        { seq: 1, stream: 'stdout', text: 'Passed!  - Failed: 0, Passed: 24, Skipped: 0, Total: 24', step: 0 },
        { seq: 2, stream: 'system', text: 'Exited with code 0.', step: 0 },
      ]}
      onRunAgain={fn()}
    />
  ),
}

export const SetupFailed: Story = {
  render: () => (
    <RunOutput
      className="w-[40rem]"
      run={run({ status: 'failed', ready: false, error: 'Setup failed (exit code 1).', endedAt: Date.now() })}
      lines={[
        { seq: 0, stream: 'system', text: 'Setup: npm install', step: null },
        { seq: 1, stream: 'stderr', text: 'npm error code ERESOLVE', step: null },
        { seq: 2, stream: 'stderr', text: 'npm error ERESOLVE unable to resolve dependency tree', step: null },
        { seq: 3, stream: 'system', text: 'Setup failed (exit code 1).', step: null },
      ]}
      onOpenUrl={fn()}
      onRunAgain={fn()}
    />
  ),
}

// ------------------------------------------------------------------ steps

const step = (name: string, status: StepRun['status'], command: string | null = `npm run ${name}`, exitCode: number | null = null): StepRun => ({
  step: command === null ? { kind: 'approve', name } : { kind: 'command', name, command },
  status,
  exitCode,
  result: null,
  costUsd: null,
})

const out = (rows: [number | null, OutputLine['stream'], string][]): OutputLine[] =>
  rows.map(([s, stream, text], seq) => ({ seq, stream, text, step: s }))

const releaseLines = out([
  [null, 'system', 'Setup: npm ci'],
  [null, 'stdout', 'added 312 packages in 4s'],
  [0, 'system', 'build: npm run build  (port 5174)'],
  [0, 'stdout', 'vite v6.2.0 building for production...'],
  [0, 'stdout', '✓ 214 modules transformed.'],
  [0, 'stdout', 'dist/index.html  0.46 kB'],
  [1, 'system', 'check: waiting for Continue or Cancel.'],
])

/** Three commands; the second failed, so the third never ran. Its output shows first. */
export const StepFailed: Story = {
  render: () => (
    <RunOutput
      className="w-[40rem]"
      run={run({
        profileName: 'Release',
        url: null,
        status: 'failed',
        error: 'test failed (exit code 1).',
        exitCode: 1,
        endedAt: Date.now(),
        steps: [step('build', 'done', 'npm run build', 0), step('test', 'failed', 'npm test', 1), step('serve', 'skipped')],
      })}
      lines={out([
        [0, 'system', 'build: npm run build  (port 5174)'],
        [0, 'stdout', '✓ built in 1.20s'],
        [1, 'system', 'test: npm test  (port 5174)'],
        [1, 'stderr', 'FAIL  src/hitbox.test.ts > hitboxes overlap'],
        [1, 'system', 'test failed (exit code 1).'],
      ])}
      onRunAgain={fn()}
    />
  ),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const tabs = c.getByRole('tablist', { name: 'Steps' })
    await expect(within(tabs).getByRole('tab', { name: /test, Failed, exit code 1/ })).toHaveAttribute('aria-selected', 'true')
    await expect(within(tabs).getByRole('tab', { name: /serve, Skipped/ })).toBeInTheDocument()
    const log = c.getByRole('log')
    await expect(within(log).getByText(/hitboxes overlap/)).toBeInTheDocument()
    await expect(within(log).queryByText(/built in/)).toBeNull()

    await userEvent.click(within(tabs).getByRole('tab', { name: /build, Done/ }))
    await expect(within(log).getByText(/built in/)).toBeInTheDocument()
    await expect(within(log).queryByText(/hitboxes overlap/)).toBeNull()
    await userEvent.click(within(tabs).getByRole('tab', { name: /serve/ }))
    await expect(within(log).getByText('Skipped.')).toBeInTheDocument()
  },
}

/**
 * Paused at an approve step: the step before it shows, with Continue and
 * Cancel. Setup's output has a tab of its own.
 */
export const AwaitingApproval: StoryObj<{ onAnswer: (proceed: boolean) => void; onStop: () => void }> = {
  args: { onAnswer: fn(), onStop: fn() },
  render: (args) => (
    <RunOutput
      className="w-[40rem]"
      run={run({
        profileName: 'Release',
        ready: false,
        status: 'awaiting_approval',
        steps: [step('build', 'done', 'npm run build', 0), step('check', 'awaiting_approval', null), step('serve', 'waiting')],
      })}
      lines={releaseLines}
      onAnswer={args.onAnswer}
      onStop={args.onStop}
      onOpenUrl={fn()}
    />
  ),
  play: async ({ canvasElement, args }) => {
    const c = within(canvasElement)
    await expect(c.getAllByText('Waiting for approval')[0]).toBeInTheDocument()
    await expect(c.getByRole('tab', { name: /check, Waiting for approval/ })).toHaveAttribute('aria-selected', 'true')
    // The build's output, to check before going on.
    const log = c.getByRole('log')
    await expect(within(log).getByText(/0\.46 kB/)).toBeInTheDocument()
    await expect(within(log).queryByText(/added 312 packages/)).toBeNull()

    const approval = c.getByRole('group', { name: 'Approval' })
    await userEvent.click(within(approval).getByRole('button', { name: 'Continue' }))
    await expect(args.onAnswer).toHaveBeenCalledWith(true)
    await userEvent.click(within(approval).getByRole('button', { name: 'Cancel' }))
    await expect(args.onAnswer).toHaveBeenLastCalledWith(false)

    await userEvent.click(c.getByRole('tab', { name: 'Setup' }))
    await expect(within(log).getByText(/added 312 packages/)).toBeInTheDocument()
    // Still answerable from any step.
    await expect(within(approval).getByRole('button', { name: 'Continue' })).toBeInTheDocument()
  },
}

/** Paused at a choice step: a button per option, and Cancel. */
export const AwaitingChoice: StoryObj<{ onAnswer: (proceed: boolean) => void; onChoose: (option: string) => void }> = {
  args: { onAnswer: fn(), onChoose: fn() },
  render: (args) => (
    <RunOutput
      className="w-[40rem]"
      run={run({
        profileName: 'Bump version',
        url: null,
        ready: false,
        status: 'awaiting_approval',
        steps: [
          step('check', 'done', 'npm run check', 0),
          {
            step: { kind: 'choice', name: 'bump', options: ['patch', 'minor', 'major'] },
            status: 'awaiting_approval',
            exitCode: null,
            result: null,
            costUsd: null,
          },
          step('version', 'waiting', 'npm version {{bump}}'),
        ],
      })}
      lines={out([
        [0, 'system', 'check: npm run check  (port 5174)'],
        [0, 'stdout', 'All good.'],
        [1, 'system', 'bump: waiting for patch, minor, major or Cancel.'],
      ])}
      onAnswer={args.onAnswer}
      onChoose={args.onChoose}
      onStop={fn()}
    />
  ),
  play: async ({ canvasElement, args }) => {
    const c = within(canvasElement)
    await expect(c.getByText('Waiting for a choice')).toBeInTheDocument()
    await expect(c.getByRole('tab', { name: /bump, Waiting/ })).toHaveAttribute('aria-selected', 'true')
    await expect(c.getByRole('log')).toHaveTextContent('bump: waiting for patch, minor, major or Cancel.')
    await expect(c.queryByRole('group', { name: 'Approval' })).toBeNull()

    const choice = c.getByRole('group', { name: 'Choice' })
    await expect(within(choice).getAllByRole('button').map((b) => b.textContent)).toEqual(['Cancel', 'patch', 'minor', 'major'])
    await userEvent.click(within(choice).getByRole('button', { name: 'minor' }))
    await expect(args.onChoose).toHaveBeenCalledWith('minor')
    await userEvent.click(within(choice).getByRole('button', { name: 'Cancel' }))
    await expect(args.onAnswer).toHaveBeenLastCalledWith(false)
  },
}

/** Cancelled at the approve step: ended, not failed; the rest skipped. */
export const Cancelled: Story = {
  render: () => (
    <RunOutput
      className="w-[40rem]"
      run={run({
        profileName: 'Release',
        ready: false,
        status: 'cancelled',
        endedAt: Date.now(),
        exitCode: 0,
        steps: [step('build', 'done', 'npm run build', 0), step('check', 'cancelled', null), step('serve', 'skipped')],
      })}
      lines={[...releaseLines, { seq: releaseLines.length, stream: 'system', text: 'Cancelled.', step: 1 }]}
      onRunAgain={fn()}
    />
  ),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await expect(c.getAllByText('Cancelled')[0]).toBeInTheDocument()
    await expect(c.queryByRole('group', { name: 'Approval' })).toBeNull()
    await expect(c.getByRole('tab', { name: /check, Cancelled/ })).toHaveAttribute('aria-selected', 'true')
    await expect(c.getByRole('button', { name: 'Run again' })).toBeInTheDocument()
  },
}

const notesAnswer = 'Rematch button on the results screen.\nThe round timer no longer pauses after a KO.'

/**
 * Paused after a Claude step: its answer (and cost) on show, and in a box to
 * edit before going on. Continue sends the edit only when there is one.
 */
export const ApproveWithResult: StoryObj<{ onAnswer: (proceed: boolean, edited?: string) => void }> = {
  args: { onAnswer: fn() },
  render: (args) => (
    <RunOutput
      className="w-[40rem]"
      run={run({
        profileName: 'Release',
        url: null,
        ready: false,
        status: 'awaiting_approval',
        exitCode: 0,
        steps: [
          { ...step('check', 'done', 'npm run check', 0), result: 'All checks passed.' },
          {
            step: { kind: 'claude', name: 'notes', prompt: 'Write release notes from git log.', model: 'sonnet', budgetUsd: null, allowEdits: false },
            status: 'done',
            exitCode: null,
            result: notesAnswer,
            costUsd: 0.0412,
          },
          step('edit-notes', 'awaiting_approval', null),
          step('release', 'waiting', 'npm run release -- --bump patch --notes-file {{notes.file}}'),
        ],
      })}
      lines={out([
        [0, 'system', 'check: npm run check  (port 5174)'],
        [0, 'stdout', 'All checks passed.'],
        [1, 'system', 'notes: asking Claude (Sonnet, reading only)'],
        [1, 'system', 'Bash: git log --oneline'],
        [1, 'stdout', 'Rematch button on the results screen.'],
        [1, 'stdout', 'The round timer no longer pauses after a KO.'],
        [1, 'system', 'Cost $0.04.'],
        [2, 'system', 'edit-notes: waiting for Continue or Cancel.'],
      ])}
      onAnswer={args.onAnswer}
      onStop={fn()}
    />
  ),
  play: async ({ canvasElement, args }) => {
    const c = within(canvasElement)
    // The answer and its cost, to check.
    await expect(c.getByRole('tab', { name: 'notes, Done, $0.04' })).toBeInTheDocument()
    await expect(within(c.getByRole('log')).getByText('The round timer no longer pauses after a KO.')).toBeInTheDocument()
    const approval = c.getByRole('group', { name: 'Approval' })
    await expect(within(approval).getByText(/check the result, edit it if needed/)).toBeInTheDocument()
    const box = within(approval).getByLabelText('Result of notes')
    await expect(box).toHaveValue(notesAnswer)

    // Unchanged: Continue alone.
    await userEvent.click(within(approval).getByRole('button', { name: 'Continue' }))
    await expect(args.onAnswer).toHaveBeenLastCalledWith(true)

    // Edited: Continue with the new text.
    await userEvent.clear(box)
    await userEvent.type(box, 'Rematch button.{Enter}No more paused timers.')
    await expect(within(approval).getByText(/Edited\. The steps after get this text\./)).toBeInTheDocument()
    await userEvent.click(within(approval).getByRole('button', { name: 'Continue' }))
    await expect(args.onAnswer).toHaveBeenLastCalledWith(true, 'Rematch button.\nNo more paused timers.')
    await userEvent.click(within(approval).getByRole('button', { name: 'Cancel' }))
    await expect(args.onAnswer).toHaveBeenLastCalledWith(false)
  },
}
