import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { ComponentType, KeyboardEvent, MouseEvent } from 'react'
import { createPortal } from 'react-dom'
import { cx } from '../../lib/cx'

export interface ContextMenuItem {
  label: string
  /** A lucide icon (or any component taking `size`/`strokeWidth`). */
  icon?: ComponentType<{ size?: number; strokeWidth?: number; className?: string }>
  /** Faint, on the right: a shortcut, a short note. */
  hint?: string
  disabled?: boolean
  /** Deletes or throws something away: drawn in danger red. */
  destructive?: boolean
  onSelect: () => void
}

/** An item, or `'separator'` for a hairline between groups. */
export type ContextMenuEntry = ContextMenuItem | 'separator'

/** Where the menu opens, in viewport pixels. */
export interface ContextMenuPoint {
  x: number
  y: number
}

/** Space kept between the menu and the window's edges. */
const EDGE = 4

/**
 * Where a `contextmenu` event wants its menu. From the keyboard (the menu key,
 * Shift+F10) there's no pointer, so it opens at the element's corner.
 */
export function menuPoint(e: MouseEvent): ContextMenuPoint {
  if (e.clientX === 0 && e.clientY === 0) {
    const r = (e.currentTarget as Element).getBoundingClientRect()
    return { x: r.left + 8, y: r.top + 8 }
  }
  return { x: e.clientX, y: e.clientY }
}

/**
 * The house right click menu. Controlled: open it from an `onContextMenu`
 * with `at={menuPoint(e)}` (and `e.preventDefault()`), close it in `onClose`.
 *
 * Portalled to <body> at `z-70`, so it opens over dialogs too, and kept inside
 * the window: near the right edge it shifts left, near the foot it opens
 * upward. Closes on a click outside, Escape, Tab, scrolling (the wheel), the window
 * resizing or losing focus, and on picking an item (closed before the item
 * runs). Focus returns to where it was.
 *
 * Keys: ↓ ↑ move (wrapping), Home End jump, Enter or Space pick. Disabled
 * items are skipped. Separators at the ends or doubled up are dropped, so
 * callers can build groups conditionally.
 */
export function ContextMenu({
  at,
  onClose,
  items,
  'aria-label': label,
}: {
  /** Open at this point; `null` is closed. */
  at: ContextMenuPoint | null
  onClose: () => void
  items: ContextMenuEntry[]
  'aria-label'?: string
}) {
  const menuRef = useRef<HTMLDivElement>(null)
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose
  const [position, setPosition] = useState<{ left: number; top: number } | null>(null)
  const entries = tidy(items)
  const open = at !== null && entries.length > 0

  // Shift into the window once the menu's size is known, before it paints.
  useLayoutEffect(() => {
    const menu = menuRef.current
    if (!open || !menu) {
      setPosition(null)
      return
    }
    const { offsetWidth: w, offsetHeight: h } = menu
    const left = Math.max(EDGE, Math.min(at.x, window.innerWidth - w - EDGE))
    const top = at.y + h > window.innerHeight - EDGE ? Math.max(EDGE, at.y - h) : at.y
    setPosition({ left, top })
  }, [open, at?.x, at?.y, entries.length])

  useEffect(() => {
    const menu = menuRef.current
    if (!open || !menu) return
    const previous = document.activeElement as HTMLElement | null
    menu.focus()

    const close = () => onCloseRef.current()
    const outside = (e: Event) => {
      if (!menu.contains(e.target as Node)) close()
    }
    document.addEventListener('pointerdown', outside, true)
    // Scrolling anywhere (a column, the board) moves what the menu was opened
    // on. The wheel, not `scroll`: the right click's own focus can scroll a
    // half-hidden card into view, and that mustn't close the menu it opened.
    window.addEventListener('wheel', outside, { capture: true, passive: true })
    window.addEventListener('resize', close)
    window.addEventListener('blur', close)
    return () => {
      document.removeEventListener('pointerdown', outside, true)
      window.removeEventListener('wheel', outside, true)
      window.removeEventListener('resize', close)
      window.removeEventListener('blur', close)
      // Back to where focus was, unless something else (a dialog) has taken it.
      const active = document.activeElement
      if (!active || active === document.body || menu.contains(active)) previous?.focus?.()
    }
  }, [open])

  if (!open) return null

  const enabled = () => [...(menuRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]:not(:disabled)') ?? [])]

  function move(e: KeyboardEvent<HTMLDivElement>, to: (index: number, count: number) => number) {
    e.preventDefault()
    const list = enabled()
    if (list.length === 0) return
    const index = list.indexOf(document.activeElement as HTMLElement)
    list[to(index, list.length)].focus()
  }

  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    // Handled here only: the board under the portal mustn't see these keys too.
    e.stopPropagation()
    switch (e.key) {
      case 'ArrowDown':
        return move(e, (i, n) => (i + 1) % n)
      case 'ArrowUp':
        return move(e, (i, n) => (i <= 0 ? n - 1 : i - 1))
      case 'Home':
        return move(e, () => 0)
      case 'End':
        return move(e, (_, n) => n - 1)
      case 'Escape':
      case 'Tab':
        // Marked handled, so an Overlay underneath doesn't close as well.
        e.preventDefault()
        onClose()
    }
  }

  return createPortal(
    <div
      ref={menuRef}
      role="menu"
      aria-label={label}
      tabIndex={-1}
      style={{ position: 'fixed', left: position?.left ?? -9999, top: position?.top ?? -9999 }}
      className="fade-in z-70 flex max-w-80 min-w-48 flex-col border border-line bg-canvas py-1 shadow-lg shadow-black/40 outline-none"
      onKeyDown={onKeyDown}
      // Its own menu stays shut: a right click in here is just a click.
      onContextMenu={(e) => e.preventDefault()}
    >
      {entries.map((entry, i) =>
        entry === 'separator' ? (
          <div key={`separator-${i}`} role="separator" className="my-1 border-t border-line" />
        ) : (
          <button
            key={`${entry.label}-${i}`}
            type="button"
            role="menuitem"
            disabled={entry.disabled}
            // Hover and the arrows share one highlight: focus.
            onPointerMove={(e) => e.currentTarget.focus()}
            onPointerLeave={() => menuRef.current?.focus()}
            onClick={() => {
              onClose()
              entry.onSelect()
            }}
            className={cx(
              'flex items-center gap-2 px-3 py-1.5 text-left text-sm transition focus:bg-fill-hover focus:outline-none disabled:opacity-50',
              entry.destructive ? 'text-danger' : 'text-fg',
            )}
          >
            {entry.icon && (
              <entry.icon
                size={14}
                strokeWidth={1.75}
                aria-hidden="true"
                className={cx('shrink-0', entry.destructive ? 'text-danger' : 'text-fg-muted')}
              />
            )}
            <span className="min-w-0 flex-1 truncate">{entry.label}</span>
            {entry.hint && <span className="shrink-0 pl-4 font-mono text-[11px] text-fg-faint">{entry.hint}</span>}
          </button>
        ),
      )}
    </div>,
    document.body,
  )
}

/** Drop separators that would sit at either end or next to another. */
function tidy(items: ContextMenuEntry[]): ContextMenuEntry[] {
  const out: ContextMenuEntry[] = []
  for (const item of items) {
    if (item === 'separator' && (out.length === 0 || out[out.length - 1] === 'separator')) continue
    out.push(item)
  }
  if (out[out.length - 1] === 'separator') out.pop()
  return out
}
