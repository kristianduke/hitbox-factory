import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, fn, userEvent, within } from 'storybook/test'
import { CrashScreen, ErrorBoundary } from './ErrorBoundary'

const meta = {
  title: 'App/CrashScreen',
  component: CrashScreen,
  args: {
    error: new Error("Cannot read properties of undefined (reading 'items')"),
    onReload: fn(),
    onHome: fn(),
  },
  parameters: { layout: 'fullscreen' },
} satisfies Meta<typeof CrashScreen>

export default meta
type Story = StoryObj<typeof meta>

/** Reload and Projects both get the app going again. */
export const Default: Story = {
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement)
    await expect(canvas.getByRole('alert')).toHaveTextContent('Something broke')
    await userEvent.click(canvas.getByRole('button', { name: 'Reload' }))
    await expect(args.onReload).toHaveBeenCalled()
    await userEvent.click(canvas.getByRole('button', { name: 'Projects' }))
    await expect(args.onHome).toHaveBeenCalled()
  },
}

function Broken(): never {
  throw new Error('Board fell over')
}

/** A render error below the boundary shows the crash screen, not an empty window. */
export const CaughtByBoundary: Story = {
  render: () => (
    <ErrorBoundary>
      <Broken />
    </ErrorBoundary>
  ),
  play: async ({ canvasElement }) => {
    const alert = await within(canvasElement).findByRole('alert')
    await expect(alert).toHaveTextContent('Something broke')
    await expect(alert).toHaveTextContent('Board fell over')
  },
}
