import { useState } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, fn, userEvent, within } from 'storybook/test'
import type { ProfileStep } from '../../bindings'
import { StepEditor, stepDraft, stepOf } from './StepEditor'

/** Holds the steps, as the profile editor does, and reports each change as saved steps. */
function Stateful({ initial, onChange }: { initial: ProfileStep[]; onChange: (steps: ProfileStep[]) => void }) {
  const [steps, setSteps] = useState(() => initial.map(stepDraft))
  return (
    <div className="w-[36rem]">
      <StepEditor
        steps={steps}
        onChange={(next) => {
          setSteps(next)
          onChange(next.map(stepOf))
        }}
      />
    </div>
  )
}

type Args = { initial: ProfileStep[]; onChange: (steps: ProfileStep[]) => void }

const meta = {
  title: 'Run/Step editor',
  parameters: { layout: 'padded' },
  render: (args) => <Stateful {...args} />,
  args: { initial: [], onChange: fn() },
} satisfies Meta<Args>

export default meta
type Story = StoryObj<Args>

const cmd = (name: string, command: string): ProfileStep => ({ kind: 'command', name, command })

/** One command step: just a Command field, as profiles always were. Add step opens the list. */
export const OneStep: Story = {
  args: { initial: [cmd('run', '')] },
  play: async ({ canvasElement, args }) => {
    const c = within(canvasElement)
    await expect(c.queryByRole('list', { name: 'Steps' })).toBeNull()
    await userEvent.type(c.getByLabelText('Command'), 'npm run dev -- --port $PORT')
    await expect(args.onChange).toHaveBeenLastCalledWith([cmd('run', 'npm run dev -- --port $PORT')])

    await userEvent.click(c.getByRole('button', { name: 'Add step' }))
    const list = c.getByRole('list', { name: 'Steps' })
    await expect(within(list).getAllByRole('listitem')).toHaveLength(2)
    await expect(c.getByLabelText('Step 1 command')).toHaveValue('npm run dev -- --port $PORT')
    await expect(c.getByLabelText('Step 2 name')).toHaveValue('step-2')
    // Back to one: the plain field again.
    await userEvent.click(c.getByRole('button', { name: 'Remove step 2' }))
    await expect(c.getByLabelText('Command')).toHaveValue('npm run dev -- --port $PORT')
  },
}

/** Several steps: reordered, retyped, renamed (a clash shows on the step) and removed. */
export const Steps: Story = {
  args: { initial: [cmd('build', 'npm run build'), cmd('test', 'npm test'), cmd('serve', 'npm run preview -- --port $PORT')] },
  play: async ({ canvasElement, args }) => {
    const c = within(canvasElement)
    await expect(c.getByRole('button', { name: 'Move step 1 up' })).toBeDisabled()
    await expect(c.getByRole('button', { name: 'Move step 3 down' })).toBeDisabled()

    // Test before build.
    await userEvent.click(c.getByRole('button', { name: 'Move step 2 up' }))
    await expect(c.getByLabelText('Step 1 name')).toHaveValue('test')
    await expect(c.getByLabelText('Step 2 name')).toHaveValue('build')

    // The test step becomes an approval.
    await userEvent.click(c.getByRole('combobox', { name: 'Step 1 type' }))
    await userEvent.click(await within(document.body).findByRole('option', { name: /Approve/ }))
    await expect(c.queryByLabelText('Step 1 command')).toBeNull()
    await expect(c.getByText('Pauses before anything runs.')).toBeInTheDocument()
    await userEvent.click(c.getByRole('button', { name: 'Move step 1 down' }))
    await expect(c.getByText(/Pauses on the output of the step before/)).toBeInTheDocument()
    await userEvent.clear(c.getByLabelText('Step 2 name'))
    await userEvent.type(c.getByLabelText('Step 2 name'), 'check')
    await expect(args.onChange).toHaveBeenLastCalledWith([
      cmd('build', 'npm run build'),
      { kind: 'approve', name: 'check' },
      cmd('serve', 'npm run preview -- --port $PORT'),
    ])

    // Names are unique, whatever their case, and identifier-like.
    await userEvent.clear(c.getByLabelText('Step 3 name'))
    await userEvent.type(c.getByLabelText('Step 3 name'), 'Build')
    await expect(c.getByText('Another step has this name.')).toBeInTheDocument()
    await expect(c.getByLabelText('Step 3 name')).toHaveAttribute('aria-invalid', 'true')
    await userEvent.clear(c.getByLabelText('Step 3 name'))
    await userEvent.type(c.getByLabelText('Step 3 name'), 'serve it')
    await expect(c.getByText(/Letters, digits, - and _/)).toBeInTheDocument()
    await userEvent.clear(c.getByLabelText('Step 3 name'))
    await userEvent.type(c.getByLabelText('Step 3 name'), 'serve')
    await expect(c.queryByText(/Letters, digits/)).toBeNull()

    await userEvent.click(c.getByRole('button', { name: 'Remove step 2' }))
    await expect(args.onChange).toHaveBeenLastCalledWith([cmd('build', 'npm run build'), cmd('serve', 'npm run preview -- --port $PORT')])
  },
}

const notes = (r: Partial<Extract<ProfileStep, { kind: 'claude' }>> = {}): ProfileStep => ({
  kind: 'claude',
  name: 'step-2',
  prompt: '',
  model: 'sonnet',
  budgetUsd: null,
  allowEdits: false,
  ...r,
})

/**
 * A Claude step: its prompt (which can use an earlier step's result), the
 * model, a budget and whether it may edit files. A budget that isn't a
 * positive number shows on the step. Switching type and back keeps it all.
 */
export const ClaudeStep: Story = {
  args: { initial: [cmd('version', 'git describe --tags')] },
  play: async ({ canvasElement, args }) => {
    const c = within(canvasElement)
    await userEvent.click(c.getByRole('button', { name: 'Add step' }))
    await userEvent.click(c.getByRole('combobox', { name: 'Step 2 type' }))
    await userEvent.click(await within(document.body).findByRole('option', { name: /^Claude/ }))
    await expect(c.queryByLabelText('Step 2 command')).toBeNull()
    await expect(args.onChange).toHaveBeenLastCalledWith([cmd('version', 'git describe --tags'), notes()])
    // How to use what an earlier step made.
    await expect(c.getByText('{{name.file}}')).toBeInTheDocument()
    await expect(c.getByText('Reads the code and git history only.', { exact: false })).toBeInTheDocument()

    // `{{` types one brace.
    await userEvent.type(c.getByLabelText('Step 2 prompt'), 'Release notes since {{{{version}}')
    await expect(c.getByRole('radio', { name: 'Sonnet' })).toHaveAttribute('aria-checked', 'true')
    await userEvent.click(c.getByRole('radio', { name: 'Opus' }))
    await userEvent.type(c.getByLabelText('Step 2 budget'), 'lots')
    await expect(c.getByText('Dollars, more than 0.')).toBeInTheDocument()
    await expect(c.getByLabelText('Step 2 budget')).toHaveAttribute('aria-invalid', 'true')
    await userEvent.clear(c.getByLabelText('Step 2 budget'))
    await userEvent.type(c.getByLabelText('Step 2 budget'), '0.5')
    await expect(c.queryByText('Dollars, more than 0.')).toBeNull()
    await userEvent.click(c.getByRole('switch', { name: 'Step 2 may edit files' }))
    await expect(c.getByText('May edit files in the run’s folder.', { exact: false })).toBeInTheDocument()
    const claude = notes({ prompt: 'Release notes since {{version}}', model: 'opus', budgetUsd: 0.5, allowEdits: true })
    await expect(args.onChange).toHaveBeenLastCalledWith([cmd('version', 'git describe --tags'), claude])

    // A command for a moment, then back: nothing lost.
    await userEvent.click(c.getByRole('combobox', { name: 'Step 2 type' }))
    await userEvent.click(await within(document.body).findByRole('option', { name: /^Command/ }))
    await expect(c.getByLabelText('Step 2 command')).toHaveValue('')
    await userEvent.click(c.getByRole('combobox', { name: 'Step 2 type' }))
    await userEvent.click(await within(document.body).findByRole('option', { name: /^Claude/ }))
    await expect(args.onChange).toHaveBeenLastCalledWith([cmd('version', 'git describe --tags'), claude])
  },
}

/** A saved Claude step opens with its settings. */
export const ClaudeStepSaved: Story = {
  args: {
    initial: [
      cmd('check', 'npm run check'),
      notes({ name: 'notes', prompt: 'Write release notes from git log.', model: 'opus', budgetUsd: 1.25 }),
    ],
  },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await expect(c.getByLabelText('Step 2 prompt')).toHaveValue('Write release notes from git log.')
    await expect(c.getByRole('radio', { name: 'Opus' })).toHaveAttribute('aria-checked', 'true')
    await expect(c.getByLabelText('Step 2 budget')).toHaveValue('1.25')
    await expect(c.getByRole('switch', { name: 'Step 2 may edit files' })).toHaveAttribute('aria-checked', 'false')
  },
}

const choice = (name: string, options: string[]): ProfileStep => ({ kind: 'choice', name, options })

/**
 * A Choice step: options typed, added, reordered and removed. Fewer than two,
 * or one twice, shows on the step.
 */
export const ChoiceStep: Story = {
  args: { initial: [cmd('check', 'npm run check')] },
  play: async ({ canvasElement, args }) => {
    const c = within(canvasElement)
    await userEvent.click(c.getByRole('button', { name: 'Add step' }))
    await userEvent.click(c.getByRole('combobox', { name: 'Step 2 type' }))
    await userEvent.click(await within(document.body).findByRole('option', { name: /^Choice/ }))
    await expect(c.queryByLabelText('Step 2 command')).toBeNull()
    await expect(c.getByText('Needs at least two options.')).toBeInTheDocument()

    await userEvent.clear(c.getByLabelText('Step 2 name'))
    await userEvent.type(c.getByLabelText('Step 2 name'), 'bump')
    await expect(c.getByText('{{bump}}')).toBeInTheDocument()
    await userEvent.type(c.getByLabelText('Step 2 option 1'), 'minor')
    await userEvent.type(c.getByLabelText('Step 2 option 2'), 'patch')
    await expect(c.queryByText('Needs at least two options.')).toBeNull()
    await userEvent.click(c.getByRole('button', { name: 'Add option' }))
    await userEvent.type(c.getByLabelText('Step 2 option 3'), 'minor')
    await expect(c.getByText('“minor” is there twice.')).toBeInTheDocument()
    await userEvent.clear(c.getByLabelText('Step 2 option 3'))
    await userEvent.type(c.getByLabelText('Step 2 option 3'), 'major')
    await expect(c.queryByText(/twice/)).toBeNull()

    // Patch first.
    await expect(c.getByRole('button', { name: 'Move option 1 up' })).toBeDisabled()
    await userEvent.click(c.getByRole('button', { name: 'Move option 2 up' }))
    await expect(args.onChange).toHaveBeenLastCalledWith([cmd('check', 'npm run check'), choice('bump', ['patch', 'minor', 'major'])])

    await userEvent.click(c.getByRole('button', { name: 'Remove option 3' }))
    await expect(args.onChange).toHaveBeenLastCalledWith([cmd('check', 'npm run check'), choice('bump', ['patch', 'minor'])])
    await userEvent.click(c.getByRole('button', { name: 'Remove option 2' }))
    await expect(c.getByText('Needs at least two options.')).toBeInTheDocument()
    await expect(c.getByRole('button', { name: 'Remove option 1' })).toBeDisabled()
  },
}

/** A saved Choice step opens with its options, in order. */
export const ChoiceStepSaved: Story = {
  args: { initial: [choice('channel', ['stable', 'beta']), cmd('publish', 'npm publish --tag {{channel}}')] },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await expect(c.getByLabelText('Step 1 option 1')).toHaveValue('stable')
    await expect(c.getByLabelText('Step 1 option 2')).toHaveValue('beta')
    await expect(c.queryByText('Needs at least two options.')).toBeNull()
  },
}
