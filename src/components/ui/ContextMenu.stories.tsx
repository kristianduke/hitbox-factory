import { useState } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, fn, userEvent, waitFor, within } from 'storybook/test'
import { Copy, Maximize2, Pencil, Trash2 } from 'lucide-react'
import { limitNativeContextMenu } from '../../lib/nativeMenu'
import { ContextMenu, menuPoint } from './ContextMenu'
import type { ContextMenuPoint } from './ContextMenu'
import { TextField } from './TextField'

function Demo({ onPick }: { onPick: (label: string) => void }) {
  const [at, setAt] = useState<ContextMenuPoint | null>(null)
  const pick = (label: string) => () => onPick(label)
  return (
    <>
      <div
        tabIndex={0}
        onContextMenu={(e) => {
          e.preventDefault()
          setAt(menuPoint(e))
        }}
        className="flex h-64 w-96 items-center justify-center border border-dashed border-line bg-canvas/60 text-xs text-fg-faint outline-none focus-visible:ring-1 focus-visible:ring-accent-line"
      >
        Right click here
      </div>
      <ContextMenu
        at={at}
        onClose={() => setAt(null)}
        aria-label="Example"
        items={[
          { label: 'Open', icon: Maximize2, onSelect: pick('Open') },
          { label: 'Rename', icon: Pencil, onSelect: pick('Rename') },
          { label: 'Duplicate', disabled: true, onSelect: pick('Duplicate') },
          'separator',
          { label: 'Copy code', icon: Copy, hint: 'HB-104', onSelect: pick('Copy code') },
          'separator',
          'separator',
          { label: 'Delete', icon: Trash2, destructive: true, onSelect: pick('Delete') },
        ]}
      />
    </>
  )
}

const meta = {
  title: 'UI/ContextMenu',
  component: Demo,
  args: { onPick: fn() },
  parameters: { layout: 'centered' },
} satisfies Meta<typeof Demo>

export default meta
type Story = StoryObj<typeof meta>

// The menu is portalled to <body>.
const page = () => within(document.body)

async function openMenu(canvasElement: HTMLElement, coords?: { clientX: number; clientY: number }) {
  const target = within(canvasElement).getByText('Right click here')
  await userEvent.pointer({ keys: '[MouseRight]', target, coords })
  return { target, menu: await page().findByRole('menu', { name: 'Example' }) }
}

/** Where the menu was placed, without the opening animation's few px of rise. */
function placed(menu: HTMLElement) {
  const left = parseFloat(menu.style.left)
  const top = parseFloat(menu.style.top)
  return { left, top, right: left + menu.offsetWidth, bottom: top + menu.offsetHeight }
}

/** Opens at the pointer; separators doubled up collapse to one. */
export const Open: Story = {
  play: async ({ canvasElement }) => {
    const box = within(canvasElement).getByText('Right click here').getBoundingClientRect()
    const { menu } = await openMenu(canvasElement, { clientX: box.left + 40, clientY: box.top + 30 })
    await waitFor(() => expect(placed(menu).left).toBe(box.left + 40))
    await expect(placed(menu).top).toBe(box.top + 30)
    await expect(within(menu).getAllByRole('separator')).toHaveLength(2)
    await expect(within(menu).getByRole('menuitem', { name: 'Duplicate' })).toBeDisabled()
  },
}

/** ↓ ↑ move past disabled items and wrap; Enter picks, closes, and hands focus back. */
export const KeyboardPick: Story = {
  play: async ({ canvasElement, args }) => {
    const { target, menu } = await openMenu(canvasElement)
    const item = (name: string) => within(menu).getByRole('menuitem', { name: new RegExp(`^${name}`) })
    await userEvent.keyboard('{ArrowDown}')
    await expect(item('Open')).toHaveFocus()
    await userEvent.keyboard('{ArrowDown}{ArrowDown}')
    // Duplicate is disabled: skipped.
    await expect(item('Copy code')).toHaveFocus()
    await userEvent.keyboard('{ArrowUp}{ArrowUp}{ArrowUp}')
    // Wrapped round from Open to the last item.
    await expect(item('Delete')).toHaveFocus()
    await userEvent.keyboard('{Home}{ArrowDown}{Enter}')
    await expect(args.onPick).toHaveBeenCalledWith('Rename')
    await waitFor(() => expect(page().queryByRole('menu')).toBeNull())
    await expect(target).toHaveFocus()
  },
}

/** Clicking an item picks it. */
export const ClickPick: Story = {
  play: async ({ canvasElement, args }) => {
    const { menu } = await openMenu(canvasElement)
    await userEvent.click(within(menu).getByRole('menuitem', { name: 'Delete' }))
    await expect(args.onPick).toHaveBeenCalledWith('Delete')
    await expect(page().queryByRole('menu')).toBeNull()
  },
}

/** Escape closes without picking. */
export const EscapeCloses: Story = {
  play: async ({ canvasElement, args }) => {
    await openMenu(canvasElement)
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(page().queryByRole('menu')).toBeNull())
    await expect(args.onPick).not.toHaveBeenCalled()
  },
}

/** A click anywhere else closes it. */
export const OutsideClickCloses: Story = {
  play: async ({ canvasElement, args }) => {
    await openMenu(canvasElement)
    await userEvent.click(document.body)
    await waitFor(() => expect(page().queryByRole('menu')).toBeNull())
    await expect(args.onPick).not.toHaveBeenCalled()
  },
}

/** Scrolling closes it; a scroll the page makes itself (focus scrolling into view) doesn't. */
export const ScrollCloses: Story = {
  play: async ({ canvasElement }) => {
    await openMenu(canvasElement)
    window.dispatchEvent(new Event('scroll'))
    await expect(page().getByRole('menu')).toBeInTheDocument()
    document.body.dispatchEvent(new WheelEvent('wheel', { bubbles: true, deltaY: 100 }))
    await waitFor(() => expect(page().queryByRole('menu')).toBeNull())
  },
}

/** Opened in the window's corner: it shifts left and opens upward, staying inside. */
export const NearTheEdge: Story = {
  play: async ({ canvasElement }) => {
    const { menu } = await openMenu(canvasElement, { clientX: window.innerWidth - 2, clientY: window.innerHeight - 2 })
    await waitFor(() => expect(placed(menu).right).toBeLessThanOrEqual(window.innerWidth))
    await expect(placed(menu).bottom).toBeLessThanOrEqual(window.innerHeight)
    await expect(placed(menu).top).toBeGreaterThanOrEqual(0)
  },
}

/** The WebView's own menu is gone, except in text fields (cut, copy, paste). */
export const NativeMenuOnlyInTextFields: Story = {
  render: () => (
    <div className="flex w-72 flex-col gap-4">
      <p className="text-sm text-fg-secondary">Plain text: no browser menu.</p>
      <TextField label="Name" value="Hurtbox editor" onChange={() => {}} />
    </div>
  ),
  play: async ({ canvasElement }) => {
    const restore = limitNativeContextMenu()
    try {
      const menu = (el: Element) => {
        const e = new MouseEvent('contextmenu', { bubbles: true, cancelable: true })
        el.dispatchEvent(e)
        return e.defaultPrevented
      }
      const canvas = within(canvasElement)
      await expect(menu(canvas.getByText(/Plain text/))).toBe(true)
      await expect(menu(canvas.getByLabelText('Name'))).toBe(false)
    } finally {
      restore()
    }
  },
}
