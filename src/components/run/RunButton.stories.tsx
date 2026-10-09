import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, fn, userEvent, within } from 'storybook/test'
import type { RunProfile } from '../../bindings'
import { RunButton } from './RunButton'

const meta = {
  title: 'Run/Run button',
  component: RunButton,
  // The menu opens upward, as it does from the card editor's footer.
  parameters: { layout: 'padded' },
  decorators: [
    (Story) => (
      <div className="flex h-72 items-end justify-end">
        <Story />
      </div>
    ),
  ],
  args: { onRun: fn(), cardCode: 'FGT-6' },
} satisfies Meta<typeof RunButton>

export default meta
type Story = StoryObj<typeof meta>

const profile = ({ command, ...p }: Partial<RunProfile> & Pick<RunProfile, 'id' | 'name'> & { command: string }): RunProfile => ({
  projectId: 'fighter',
  steps: [{ kind: 'command', name: 'run', command }],
  workingDir: '',
  env: [],
  url: null,
  setupCommand: null,
  copyFiles: [],
  sortOrder: 0,
  createdAt: 0,
  updatedAt: 0,
  ...p,
})

const web = profile({
  id: 'web',
  name: 'Web preview',
  command: 'npm run dev -- --port $PORT',
  url: 'http://localhost:$PORT',
  setupCommand: 'npm install',
  copyFiles: ['web/.env.local'],
})
const tests = profile({ id: 'tests', name: 'Edit mode tests', command: 'dotnet test', sortOrder: 1 })

/** One profile: the button runs it straight away. */
export const OneProfile: Story = {
  args: { profiles: [web] },
  play: async ({ canvasElement, args }) => {
    await userEvent.click(within(canvasElement).getByRole('button', { name: 'Run Web preview' }))
    await expect(args.onRun).toHaveBeenCalledWith('web', false)
  },
}

/** Its setup has run here: the chevron offers to run it again. */
export const OneProfileSetUp: Story = {
  args: { profiles: [web], setupRan: ['web'] },
  play: async ({ canvasElement, args }) => {
    const c = within(canvasElement)
    await userEvent.click(c.getByRole('button', { name: 'More run options' }))
    await userEvent.click(c.getByRole('menuitem', { name: /Run setup again/ }))
    await expect(args.onRun).toHaveBeenCalledWith('web', true)
  },
}

/** Several profiles: pick one from the menu. Escape closes it. */
export const SeveralProfiles: Story = {
  args: { profiles: [web, tests], setupRan: ['web'] },
  play: async ({ canvasElement, args }) => {
    const c = within(canvasElement)
    await userEvent.click(c.getByRole('button', { name: 'Run' }))
    await expect(c.getByRole('menuitem', { name: /Web preview: run setup again/ })).toBeInTheDocument()
    await userEvent.keyboard('{Escape}')
    await expect(c.queryByRole('menu')).toBeNull()
    await userEvent.click(c.getByRole('button', { name: 'Run' }))
    await userEvent.click(c.getByRole('menuitem', { name: /Edit mode tests/ }))
    await expect(args.onRun).toHaveBeenCalledWith('tests', false)
  },
}

/** A profile already running on the card can't be started twice. */
export const AlreadyRunning: Story = {
  args: { profiles: [web, tests], running: ['web'] },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.click(c.getByRole('button', { name: 'Run' }))
    await expect(c.getByRole('menuitem', { name: /Web preview/ })).toBeDisabled()
  },
}

/** An agent is working on the card: asked first, since it's using that folder. */
export const AgentWorking: Story = {
  args: { profiles: [web], agentWorking: true },
  play: async ({ canvasElement, args }) => {
    await userEvent.click(within(canvasElement).getByRole('button', { name: 'Run Web preview' }))
    const dialog = within(document.body).getByRole('dialog', { name: 'An agent is working here' })
    await expect(args.onRun).not.toHaveBeenCalled()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Run anyway' }))
    await expect(args.onRun).toHaveBeenCalledWith('web', false)
  },
}

/** A run on the card is paused at an approve step: it says so, in the menu too. */
export const WaitingForApproval: Story = {
  args: { profiles: [web, tests], running: ['web'], waiting: ['web'] },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await expect(c.getByText('Waiting for approval')).toBeInTheDocument()
    await userEvent.click(c.getByRole('button', { name: 'Run' }))
    await expect(c.getByRole('menuitem', { name: /Web preview\s*Waiting for approval/ })).toBeDisabled()
  },
}
