import { useState } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, fn, userEvent, waitFor, within } from 'storybook/test'
import { Pencil, Trash2 } from 'lucide-react'
import { Avatar } from './Avatar'
import { Badge } from './Badge'
import { Button } from './Button'
import { Dialog } from './Dialog'
import { IconButton } from './IconButton'
import { Overlay, OverlayField } from './Overlay'

const meta = {
  title: 'UI/Overlay',
  component: Overlay,
  args: {
    open: true,
    onClose: fn(),
    eyebrow: 'HB-104',
    title: 'Hurtbox editor',
    size: 'lg',
  },
  argTypes: {
    size: { control: 'inline-radio', options: ['sm', 'md', 'lg', 'xl'] },
  },
  parameters: { layout: 'fullscreen' },
} satisfies Meta<typeof Overlay>

export default meta
type Story = StoryObj<typeof meta>

const body = (
  <div className="flex flex-col gap-4 text-sm text-fg-secondary">
    <p>
      Drag handles on each box, snapping to whole pixels. Boxes live in the frame's local space, so
      moving the sprite's origin moves every box with it.
    </p>
    <p className="text-xs font-medium uppercase tracking-wider text-fg-muted">Acceptance</p>
    <ul className="list-inside list-disc space-y-1 marker:text-fg-dim">
      <li>Resize from any edge or corner</li>
      <li>Shift constrains to the dominant axis</li>
      <li>Arrow keys nudge by 1px, Shift+arrow by 8px</li>
    </ul>
  </div>
)

const aside = (
  <>
    <OverlayField label="Status">
      <Badge tone="accent">In progress</Badge>
    </OverlayField>
    <OverlayField label="Assignee">
      <span className="flex items-center gap-2">
        <Avatar name="Kai" size="sm" /> Kai
      </span>
    </OverlayField>
    <OverlayField label="Tags">
      <span className="flex flex-wrap gap-1">
        <Badge>Editor</Badge>
        <Badge>UI</Badge>
      </span>
    </OverlayField>
    <OverlayField label="Updated">
      <span className="font-mono text-xs">2026-10-08 19:24</span>
    </OverlayField>
  </>
)

/** A card opened for detail: body on the left, metadata in the side column. */
export const CardDetail: Story = {
  args: {
    children: body,
    aside,
    actions: <IconButton label="Edit" icon={Pencil} variant="bare" size="sm" />,
    footer: (
      <>
        <Button variant="danger" icon={Trash2} className="mr-auto">
          Delete
        </Button>
        <Button variant="ghost">Close</Button>
        <Button variant="primary">Save</Button>
      </>
    ),
  },
}

/** The title and the close button share a centre line, with or without an eyebrow and description. */
async function expectTitleCentred() {
  const page = within(document.body)
  const dialog = page.getByRole('dialog')
  const title = within(dialog).getByRole('heading', { level: 2 }).getBoundingClientRect()
  const close = within(dialog).getByRole('button', { name: 'Close' }).getBoundingClientRect()
  const centre = (r: DOMRect) => r.top + r.height / 2
  await expect(Math.abs(centre(title) - centre(close))).toBeLessThan(1)
}

export const BodyOnly: Story = {
  args: { size: 'md', children: body, description: 'Opened from the Backlog.' },
  play: expectTitleCentred,
}

/** Just a title, the way Generate and the confirm dialogs use it. */
export const TitleOnly: Story = {
  args: {
    size: 'sm',
    eyebrow: undefined,
    title: 'Generate',
    children: <p className="text-sm text-fg-secondary">A plain title lines up with the close button.</p>,
    footer: <Button variant="primary">Done</Button>,
  },
  play: expectTitleCentred,
}

/** Header and footer stay pinned; only the body scrolls. */
export const LongContent: Story = {
  args: {
    aside,
    footer: <Button variant="primary">Done</Button>,
    children: (
      <div className="flex flex-col gap-3 text-sm text-fg-secondary">
        {Array.from({ length: 40 }, (_, i) => (
          <p key={i}>
            <span className="font-mono text-xs text-fg-faint">{String(i + 1).padStart(2, '0')}</span>{' '}
            Frame {i + 1}: hurtbox 32×64 at (−16, −64), hitbox inactive.
          </p>
        ))}
      </div>
    ),
  },
}

function Nested() {
  const [open, setOpen] = useState(true)
  const [confirm, setConfirm] = useState(false)
  return (
    <div className="flex h-dvh items-center justify-center">
      <Button variant="primary" onClick={() => setOpen(true)}>
        Open card
      </Button>
      <Overlay
        open={open}
        onClose={() => setOpen(false)}
        eyebrow="HB-106"
        title="Undo / redo stack"
        size="md"
        footer={
          <Button variant="danger" icon={Trash2} onClick={() => setConfirm(true)}>
            Delete
          </Button>
        }
      >
        <p className="text-sm text-fg-secondary">Delete asks first. Escape closes only the confirm.</p>
      </Overlay>
      <Dialog
        open={confirm}
        onClose={() => setConfirm(false)}
        title="Delete card?"
        description="This cannot be undone."
        footer={
          <>
            <Button variant="ghost" onClick={() => setConfirm(false)}>
              Cancel
            </Button>
            <Button
              variant="danger"
              onClick={() => {
                setConfirm(false)
                setOpen(false)
              }}
            >
              Delete
            </Button>
          </>
        }
      />
    </div>
  )
}

/** A Dialog opened from inside an Overlay. Escape peels them off one at a time. */
export const WithConfirm: Story = {
  render: () => <Nested />,
  play: async () => {
    // Portalled to <body>, so query the document rather than the canvas.
    const page = within(document.body)
    await userEvent.click(page.getByRole('button', { name: 'Delete' }))
    await waitFor(() => expect(page.getByRole('dialog', { name: 'Delete card?' })).toBeVisible())

    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(page.queryByRole('dialog', { name: 'Delete card?' })).toBeNull())
    await expect(page.getByRole('dialog', { name: 'Undo / redo stack' })).toBeVisible()

    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(page.queryByRole('dialog')).toBeNull())
  },
}
