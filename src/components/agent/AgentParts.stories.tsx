import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, fn, userEvent, within } from 'storybook/test'
import type { AgentReport as Report } from '../../bindings'
import { AgentReport } from './AgentReport'
import { RunStatusBadge } from './RunStatus'
import { UsageMeters } from './UsageMeters'

const meta = {
  title: 'Agent/Parts',
  parameters: { layout: 'padded' },
} satisfies Meta

export default meta
type Story = StoryObj

const done: Report = {
  status: 'complete',
  summary:
    'Added `DashAbility` to the player prefab: **Shift** dashes 3 units with an 8-frame i-frame window, then a 0.5s cooldown.',
  questions: [],
  testingNotes: 'Open `Scenes/Arena`, enter Play mode, hold a direction and press **Shift**. The dummy’s hits should pass through you during the dash.',
  followUps: ['The dash has no animation yet; the run cycle plays through it.', 'Cooldown isn’t shown in the HUD.'],
}

const asking: Report = {
  status: 'needs_input',
  summary: "I haven't written any code for the save system. The choice between local and cloud saves changes the architecture.",
  questions: [
    { question: 'Should saves be local JSON files or cloud saves?', options: ['Local JSON in persistentDataPath', 'Unity Cloud Save'] },
    { question: 'How many save slots?', options: [] },
  ],
  testingNotes: null,
  followUps: [],
}

export const ReportComplete: Story = { render: () => <AgentReport report={done} className="w-[36rem]" /> }

export const ReportWithQuestions: StoryObj<{ onPick: (question: string, option: string, index: number) => void }> = {
  args: { onPick: fn() },
  render: (args) => <AgentReport report={asking} className="w-[36rem]" onPickOption={args.onPick} />,
  play: async ({ canvasElement, args }) => {
    await userEvent.click(within(canvasElement).getByRole('button', { name: 'Unity Cloud Save' }))
    await expect(args.onPick).toHaveBeenCalledWith('Should saves be local JSON files or cloud saves?', 'Unity Cloud Save', 0)
  },
}

export const StatusBadges: Story = {
  render: () => (
    <div className="flex gap-2">
      {(['running', 'complete', 'needs_input', 'failed', 'stopped'] as const).map((s) => (
        <RunStatusBadge key={s} status={s} />
      ))}
    </div>
  ),
}

const inAnHour = Date.now() / 1000 + 3600
export const Usage: Story = {
  render: () => (
    <div className="flex w-72 flex-col gap-8">
      <UsageMeters
        limit={{
          status: 'allowed',
          fiveHour: { utilization: 0.11, resetsAt: inAnHour },
          sevenDay: { utilization: 0.82, resetsAt: inAnHour + 3 * 86_400 },
        }}
      />
      <UsageMeters limit={null} />
    </div>
  ),
}
