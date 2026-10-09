import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, fn, userEvent, waitFor, within } from 'storybook/test'
import { FollowUpsButton } from './FollowUpsButton'

const parentClick = fn()

const meta = {
  title: 'Agent/FollowUpsButton',
  component: FollowUpsButton,
  args: {
    followUps: ['The dash has no animation yet.', 'Cooldown isn’t shown in the HUD.'],
    onGenerate: fn(),
  },
  parameters: { layout: 'centered' },
  // Inside something clickable, like a board card.
  decorators: [
    (Story) => (
      <div onClick={parentClick} className="border border-line p-3 text-xs">
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof FollowUpsButton>

export default meta
type Story = StoryObj<typeof meta>

const page = () => within(document.body)

export const Default: Story = {}

export const Nothing: Story = { args: { followUps: [] } }

/** Picking one hands its text over and closes the list. */
export const Pick: Story = {
  beforeEach: () => parentClick.mockClear(),
  play: async ({ canvasElement, args }) => {
    await userEvent.click(within(canvasElement).getByRole('button', { name: '2 left for later' }))
    const menu = await page().findByRole('menu', { name: 'Left for later' })
    await userEvent.click(within(menu).getByRole('menuitem', { name: /Cooldown/ }))
    await expect(args.onGenerate).toHaveBeenCalledWith('Cooldown isn’t shown in the HUD.')
    // None of it reached the thing around the button.
    await expect(parentClick).not.toHaveBeenCalled()
    await waitFor(() => expect(page().queryByRole('menu')).toBeNull())
  },
}
