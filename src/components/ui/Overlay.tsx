import { useEffect, useId, useRef } from 'react'
import type { ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { X } from 'lucide-react'
import { cx } from '../../lib/cx'
import { IconButton } from './IconButton'

export type OverlaySize = 'sm' | 'md' | 'lg' | 'xl'

const widths: Record<OverlaySize, string> = {
  sm: 'max-w-md',
  md: 'max-w-2xl',
  lg: 'max-w-4xl',
  xl: 'max-w-6xl',
}

export interface OverlayProps {
  open: boolean
  onClose: () => void
  title: ReactNode
  /**
   * The dialog's accessible name, when `title` isn't plain text (an editable
   * title input, say). Without it the dialog is named by the title.
   */
  label?: string
  /** Small monospace line above the title, a reference like `HB-104`. */
  eyebrow?: ReactNode
  /** Under the title. */
  description?: ReactNode
  /** On the header row, left of the close button. */
  actions?: ReactNode
  /** A `Tabs` row at the foot of the header, over the body it switches. */
  tabs?: ReactNode
  /** A side column for metadata (status, assignee, dates). Stacks under the body when narrow. */
  aside?: ReactNode
  /** Pinned action row, right-aligned. Put the primary action last. */
  footer?: ReactNode
  size?: OverlaySize
  /** Escape and scrim clicks close it. Turn off for anything with unsaved input. */
  dismissible?: boolean
  children?: ReactNode
}

/**
 * The centred overlay: a panel over a black scrim, for looking at one thing
 * in detail (a card's contents, a settings form, a preview) without leaving
 * the screen underneath.
 *
 * - Portalled to <body>, so a scrolling or `overflow-hidden` parent (a kanban
 *   column, say) can't clip it, and its `z-60` is relative to the page.
 * - The header and footer stay put; only the body scrolls, so the title and
 *   the actions are always in reach however long the content is.
 * - Focus moves in on open, Tab cycles inside, and focus returns to whatever
 *   opened it on close. The page behind doesn't scroll.
 * - Overlays stack: Escape closes only the topmost, so a confirm Dialog opened
 *   from inside an Overlay closes on its own.
 *
 * The scrim is black in both themes: dimming what's behind doesn't invert.
 */
export function Overlay({
  open,
  onClose,
  title,
  label,
  eyebrow,
  description,
  actions,
  tabs,
  aside,
  footer,
  size = 'md',
  dismissible = true,
  children,
}: OverlayProps) {
  const titleId = useId()
  const panelRef = useRef<HTMLDivElement>(null)
  // Latest values for the effect, so a parent re-rendering with a fresh
  // `onClose` doesn't tear down and re-run the open/close focus dance.
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose
  const dismissibleRef = useRef(dismissible)
  dismissibleRef.current = dismissible

  useEffect(() => {
    if (!open) return
    const panel = panelRef.current
    if (!panel) return

    const token = Symbol('overlay')
    stack.push(token)
    lockScroll()
    // Whatever had focus before opening, restored on close. If something
    // inside already claimed focus (an `autoFocus` field), leave it there.
    const previous = (panel.contains(document.activeElement) ? lastOutsideFocus : document.activeElement) as HTMLElement | null
    if (!panel.contains(document.activeElement)) panel.focus()

    const onKey = (e: KeyboardEvent) => {
      if (stack[stack.length - 1] !== token) return
      // A control inside that used the key itself (a Select closing its list,
      // a drag being cancelled) marks it handled; that Escape isn't ours.
      if (e.defaultPrevented) return
      if (e.key === 'Escape' && dismissibleRef.current) {
        e.preventDefault()
        onCloseRef.current()
      } else if (e.key === 'Tab') {
        trapTab(e, panel)
      }
    }
    // Bubble phase on the document: the last stop, after anything inside has
    // had its chance to handle (and preventDefault) the key.
    document.addEventListener('keydown', onKey)

    return () => {
      document.removeEventListener('keydown', onKey)
      stack.splice(stack.indexOf(token), 1)
      unlockScroll()
      // Unless an overlay opening in this one's place has already taken focus.
      const active = document.activeElement
      if (panel.contains(active) || !active?.closest('[role="dialog"]')) previous?.focus?.()
    }
  }, [open])

  if (!open) return null

  return createPortal(
    <div
      className="fade-in fixed inset-0 z-60 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm sm:p-6"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && dismissible) onClose()
      }}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label={label}
        aria-labelledby={label ? undefined : titleId}
        tabIndex={-1}
        className={cx(
          'pop-in flex max-h-full w-full flex-col border border-line bg-canvas shadow-2xl shadow-black/50 outline-none',
          widths[size],
        )}
      >
        {/* The eyebrow and description sit outside the title row, so the close
            button lines up with the title whatever surrounds it. */}
        <header className="flex shrink-0 flex-col border-b border-line px-6 py-4">
          {eyebrow && (
            <p className="mb-1 font-mono text-[11px] tracking-wider text-fg-faint">{eyebrow}</p>
          )}
          <div className="flex items-center justify-between gap-4">
            {typeof title === 'string' || typeof title === 'number' ? (
              <h2 id={titleId} className="heading min-w-0 flex-1 text-lg leading-tight text-fg">
                {title}
              </h2>
            ) : (
              <div id={titleId} className="min-w-0 flex-1">
                {title}
              </div>
            )}
            <div className="-my-1 -mr-2 flex shrink-0 items-center gap-2">
              {actions}
              <IconButton label="Close" icon={X} variant="bare" size="sm" onClick={onClose} />
            </div>
          </div>
          {description && <p className="mt-1 text-xs text-fg-faint">{description}</p>}
          {tabs && <div className="mt-3 -mb-1">{tabs}</div>}
        </header>

        {(children || aside) && (
          <div className="flex min-h-0 flex-1 flex-col overflow-y-auto md:flex-row md:overflow-hidden">
            {children && (
              // A stack: anything dropped in gets the same spacing as its siblings.
              <div className="flex min-w-0 flex-1 flex-col gap-6 px-6 py-5 md:overflow-y-auto">
                {children}
              </div>
            )}
            {aside && (
              <aside className="flex shrink-0 flex-col gap-5 border-t border-line bg-raised/40 px-5 py-5 md:w-64 md:overflow-y-auto md:border-t-0 md:border-l">
                {aside}
              </aside>
            )}
          </div>
        )}

        {footer && (
          <footer className="flex shrink-0 justify-end gap-2 border-t border-line px-6 py-3">
            {footer}
          </footer>
        )}
      </div>
    </div>,
    document.body,
  )
}

/**
 * A titled block for an Overlay's body, the unit to reach for when adding
 * content. The body stacks them with even spacing; give each a title, and
 * `actions` (an "Add item" button, a count) on the right of its heading.
 */
export function OverlaySection({
  title,
  actions,
  className,
  children,
}: {
  title?: ReactNode
  actions?: ReactNode
  className?: string
  children: ReactNode
}) {
  return (
    <section className={cx('flex flex-col gap-2', className)}>
      {(title || actions) && (
        <div className="flex min-h-6 items-center justify-between gap-3">
          {title && (
            <h3 className="text-xs font-medium uppercase tracking-wider text-fg-muted">{title}</h3>
          )}
          {actions && <div className="ml-auto flex items-center gap-2">{actions}</div>}
        </div>
      )}
      {children}
    </section>
  )
}

/** A label/value pair for an Overlay's `aside`: `<OverlayField label="Status">…</OverlayField>`. */
export function OverlayField({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      <p className="text-[10px] font-medium uppercase tracking-wider text-fg-faint">{label}</p>
      <div className="text-sm text-fg-secondary">{children}</div>
    </div>
  )
}

// Open overlays, innermost last. Module-level: there's one document.
const stack: symbol[] = []

// An `autoFocus` child takes focus during commit, before the open effect runs,
// so by then document.activeElement no longer says what was focused before.
// Track the last focus outside any overlay so it can still be handed back.
let lastOutsideFocus: Element | null = null
if (typeof document !== 'undefined') {
  document.addEventListener(
    'focusin',
    (e) => {
      const target = e.target as Element
      if (!target.closest?.('[role="dialog"]')) lastOutsideFocus = target
    },
    true,
  )
}

let locks = 0
let savedOverflow = ''
function lockScroll() {
  if (locks++ === 0) {
    savedOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
  }
}
function unlockScroll() {
  if (--locks === 0) document.body.style.overflow = savedOverflow
}

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'

/** Keep Tab inside the panel: wrap from the last focusable to the first, and back. */
function trapTab(e: KeyboardEvent, panel: HTMLElement) {
  const items = Array.from(panel.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
    (el) => el.offsetParent !== null,
  )
  if (items.length === 0) {
    e.preventDefault()
    panel.focus()
    return
  }
  const first = items[0]
  const last = items[items.length - 1]
  const active = document.activeElement
  if (e.shiftKey && (active === first || active === panel)) {
    e.preventDefault()
    last.focus()
  } else if (!e.shiftKey && active === last) {
    e.preventDefault()
    first.focus()
  }
}
