import type { Meta, StoryObj } from '@storybook/react-vite'
import { Plus, Settings } from 'lucide-react'
import { expect, fn, userEvent, within } from 'storybook/test'
import { GridBackground } from '../brand/GridBackground'
import { Button } from '../ui/Button'
import { IconButton } from '../ui/IconButton'
import { AppBar } from './AppBar'

const meta = {
  title: 'Desktop/AppBar',
  component: AppBar,
  args: { trail: ['Projects'], previewWindowControls: true },
  parameters: { layout: 'fullscreen' },
  decorators: [
    (Story) => (
      <div className="relative h-80">
        <Story />
        <div className="absolute inset-x-0 bottom-0 top-15">
          <GridBackground />
        </div>
      </div>
    ),
  ],
} satisfies Meta<typeof AppBar>

export default meta
type Story = StoryObj<typeof meta>

export const Default: Story = {}

export const WithActions: Story = {
  args: {
    trail: ['Projects', 'Street Fighter'],
    children: (
      <>
        <IconButton label="Settings" icon={Settings} variant="bare" />
        <Button size="sm" variant="primary" icon={Plus}>New hitbox</Button>
      </>
    ),
  },
}

/** With `home`, the mark and title are a link; the rest of the bar still drags. */
export const HomeLink: Story = {
  args: { home: { href: '#/', onClick: fn((e) => e.preventDefault()) } },
  play: async ({ args, canvasElement }) => {
    const bar = within(canvasElement)
    const link = bar.getByRole('link', { name: 'All projects' })
    await userEvent.click(link)
    await expect(args.home?.onClick).toHaveBeenCalledOnce()
    await expect(link).not.toHaveAttribute('data-tauri-drag-region')
    await expect(bar.getByRole('banner')).toHaveAttribute('data-tauri-drag-region')
  },
}
