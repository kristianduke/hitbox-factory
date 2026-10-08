import { useState } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { fn } from 'storybook/test'
import { Button } from './Button'
import { Dialog } from './Dialog'

const meta = {
  title: 'UI/Dialog',
  component: Dialog,
  args: {
    open: true,
    onClose: fn(),
    title: 'Delete hitbox',
    description: 'This cannot be undone.',
    children: <p className="text-sm text-fg-secondary">“Ryu – standing medium punch” will be removed.</p>,
    footer: (
      <>
        <Button variant="ghost">Cancel</Button>
        <Button variant="danger">Delete</Button>
      </>
    ),
  },
  parameters: { layout: 'fullscreen' },
} satisfies Meta<typeof Dialog>

export default meta
type Story = StoryObj<typeof meta>

export const Open: Story = {}

function Interactive() {
  const [open, setOpen] = useState(false)
  return (
    <div className="flex h-96 items-center justify-center">
      <Button variant="primary" onClick={() => setOpen(true)}>
        Open dialog
      </Button>
      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        title="Rename"
        footer={<Button variant="primary" onClick={() => setOpen(false)}>Done</Button>}
      >
        <p className="text-sm text-fg-secondary">Escape or a click on the scrim closes it.</p>
      </Dialog>
    </div>
  )
}

export const Trigger: Story = { render: () => <Interactive /> }
