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
