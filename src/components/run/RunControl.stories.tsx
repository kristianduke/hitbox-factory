import { useState } from 'react'
import type { ComponentProps } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, fn, userEvent, within } from 'storybook/test'
import type { RunProfile } from '../../bindings'
import { RunControl } from './RunControl'

/** Holds the active profile, as the project bar does. */
function Stateful(props: ComponentProps<typeof RunControl>) {
  const [activeId, setActiveId] = useState(props.activeId)
  return (
    <RunControl
      {...props}
      activeId={activeId}
      onPick={(id) => {
        setActiveId(id)
        props.onPick(id)
      }}
    />
  )
}

const meta = {
  title: 'Run/Run control',
  component: RunControl,
  // The right end of the project bar.
  parameters: { layout: 'padded' },
  decorators: [
    (Story) => (
      <div className="flex h-12 items-center justify-end border-b border-line px-4">
        <Story />
      </div>
    ),
  ],
  render: (args) => <Stateful {...args} />,
  args: { profiles: [], onPick: fn(), onRun: fn(), onStop: fn() },
} satisfies Meta<typeof RunControl>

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
})
const tests = profile({ id: 'tests', name: 'Edit mode tests', command: 'dotnet test', sortOrder: 1 })
const game = profile({ id: 'game', name: 'Game', command: 'Builds/Fighter.exe', sortOrder: 2 })

const body = () => within(document.body)

/** No profiles: nothing shows. */
export const NoProfiles: Story = {
  play: async ({ canvasElement }) => {
    await expect(within(canvasElement).queryByRole('combobox')).toBeNull()
    await expect(within(canvasElement).queryByRole('button')).toBeNull()
  },
}

/** One profile: it's active, and Play runs it. */
export const OneProfile: Story = {
  args: { profiles: [web] },
  play: async ({ canvasElement, args }) => {
    const c = within(canvasElement)
    await expect(c.getByRole('combobox', { name: 'Run profile' })).toHaveTextContent('Web preview')
    await userEvent.click(c.getByRole('button', { name: 'Run Web preview' }))
    await expect(args.onRun).toHaveBeenCalledOnce()
  },
}

/** Several: the first is active until another is picked; Play runs the pick. */
export const SeveralProfiles: Story = {
  args: { profiles: [web, tests, game] },
  play: async ({ canvasElement, args }) => {
    const c = within(canvasElement)
    const select = c.getByRole('combobox', { name: 'Run profile' })
    await expect(select).toHaveTextContent('Web preview')
    await userEvent.click(select)
    await userEvent.click(body().getByRole('option', { name: /Edit mode tests/ }))
    await expect(args.onPick).toHaveBeenCalledWith('tests')
    await expect(select).toHaveTextContent('Edit mode tests')
    await userEvent.click(c.getByRole('button', { name: 'Run Edit mode tests' }))
    await expect(args.onRun).toHaveBeenCalledOnce()
  },
}

/** A remembered pick that's since been deleted: back to the first. */
export const PickGone: Story = {
  args: { profiles: [web, tests], activeId: 'deleted' },
  play: async ({ canvasElement }) => {
    await expect(within(canvasElement).getByRole('combobox', { name: 'Run profile' })).toHaveTextContent('Web preview')
  },
}

/** The active profile is running: Play is Stop. Its output was closed, so it can be shown again. */
export const Running: Story = {
  args: { profiles: [web, tests], activeId: 'web', running: ['web'], onShowOutput: fn() },
  play: async ({ canvasElement, args }) => {
    const c = within(canvasElement)
    await expect(c.queryByRole('button', { name: 'Run Web preview' })).toBeNull()
    await userEvent.click(c.getByRole('button', { name: 'Stop Web preview' }))
    await expect(args.onStop).toHaveBeenCalledOnce()
    await userEvent.click(c.getByRole('button', { name: 'Show output' }))
    await expect(args.onShowOutput).toHaveBeenCalledOnce()
    // Another profile isn't running: picking it brings Play back.
    await userEvent.click(c.getByRole('combobox', { name: 'Run profile' }))
    await userEvent.click(body().getByRole('option', { name: /Edit mode tests/ }))
    await expect(c.getByRole('button', { name: 'Run Edit mode tests' })).toBeInTheDocument()
  },
}

/** Starting: Play spins until the run is under way. */
export const Starting: Story = {
  args: { profiles: [web], starting: true },
}

/** The active profile is paused at an approve step: Waiting brings up its output to answer. */
export const WaitingForApproval: Story = {
  args: { profiles: [web, tests], activeId: 'web', running: ['web'], waiting: ['web'], onReview: fn() },
  play: async ({ canvasElement, args }) => {
    const c = within(canvasElement)
    await userEvent.click(c.getByRole('button', { name: 'Waiting' }))
    await expect(args.onReview).toHaveBeenCalledOnce()
    await expect(c.getByRole('button', { name: 'Stop Web preview' })).toBeInTheDocument()
    await userEvent.click(c.getByRole('combobox', { name: 'Run profile' }))
    await expect(body().getByRole('option', { name: /Web preview\s*Waiting for approval/ })).toBeInTheDocument()
  },
}
