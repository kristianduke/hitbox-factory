import { useEffect, useState } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, fn, userEvent, waitFor, within } from 'storybook/test'
import type { OutputLine, ProfileRun } from '../../bindings'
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
const lines = (n = script.length): OutputLine[] => script.slice(0, n).map(([stream, text], seq) => ({ seq, stream, text }))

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
      lines={stopped ? [...shown, { seq: shown.length, stream: 'system', text: 'Stopped.' }] : shown}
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
        { seq: 0, stream: 'system', text: 'dotnet test  (port 5175)' },
        { seq: 1, stream: 'stdout', text: 'Passed!  - Failed: 0, Passed: 24, Skipped: 0, Total: 24' },
        { seq: 2, stream: 'system', text: 'Exited with code 0.' },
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
        { seq: 0, stream: 'system', text: 'Setup: npm install' },
        { seq: 1, stream: 'stderr', text: 'npm error code ERESOLVE' },
        { seq: 2, stream: 'stderr', text: 'npm error ERESOLVE unable to resolve dependency tree' },
        { seq: 3, stream: 'system', text: 'Setup failed (exit code 1).' },
      ]}
      onOpenUrl={fn()}
      onRunAgain={fn()}
    />
  ),
}
