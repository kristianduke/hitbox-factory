import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import type { KeyboardEvent, ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Check, ChevronDown } from 'lucide-react'
import { cx } from '../../lib/cx'

export interface SelectOption {
  value: string
  label: string
  /** A second line under the label, in the list only. */
  description?: string
  /** Before the label, in the list and in the closed control, an avatar, an icon, a colour dot. */
  leading?: ReactNode
  disabled?: boolean
}

export interface SelectProps {
  value: string
  onChange: (value: string) => void
  options: SelectOption[]
  /** Shown when `value` matches no option. */
  placeholder?: string
  disabled?: boolean
  id?: string
  className?: string
  'aria-label'?: string
  'aria-invalid'?: boolean
  'aria-describedby'?: string
}

/**
 * The house dropdown. A button that opens a listbox of options, following the
 * WAI-ARIA "select-only combobox" pattern.
 *
 * Focus never leaves the button: the highlighted option is tracked with
 * `aria-activedescendant`. That keeps it working inside an Overlay, its focus
 * trap only ever sees the button, and the list itself is portalled to <body>
 * and positioned against the button, so a scrolling parent can't clip it.
 *
 * Keys, closed: ↓ ↑ Enter Space open; typing jumps to a match.
 * Open: ↓ ↑ Home End move; Enter Space pick; Tab picks and moves on;
 * Escape closes (and only closes; an Overlay around it stays open).
 */
export function Select({
  value,
  onChange,
  options,
  placeholder = 'Select…',
  disabled,
  id,
  className,
  ...aria
}: SelectProps) {
  const autoId = useId()
  const buttonId = id ?? autoId
  const listId = `${buttonId}-list`
  const optionId = (i: number) => `${buttonId}-opt-${i}`

  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(-1)
  const buttonRef = useRef<HTMLButtonElement>(null)
  const listRef = useRef<HTMLUListElement>(null)
  const [position, setPosition] = useState<{
    left: number
    width: number
    maxHeight: number
    /** Exactly one of these: `top` when opening down, `bottom` (from the viewport's foot) when opening up. */
    top?: number
    bottom?: number
  } | null>(null)
  const typed = useRef({ text: '', at: 0 })

  const selectedIndex = options.findIndex((o) => o.value === value)
  const selected = options[selectedIndex]

  function openList(at = selectedIndex >= 0 ? selectedIndex : firstEnabled(options)) {
    if (disabled) return
    setActive(at)
    setOpen(true)
  }

  function choose(index: number) {
    const option = options[index]
    if (!option || option.disabled) return
    if (option.value !== value) onChange(option.value)
    setOpen(false)
  }

  // Place the list under the button, or above it when there's more room there.
  useLayoutEffect(() => {
    if (!open) return
    function place() {
      const rect = buttonRef.current?.getBoundingClientRect()
      if (!rect) return
      const gap = 4
      const below = window.innerHeight - rect.bottom - gap - 8
      const aboveSpace = rect.top - gap - 8
      const want = Math.min(280, (listRef.current?.scrollHeight ?? 280) + 2)
      const above = below < want && aboveSpace > below
      setPosition({
        left: rect.left,
        width: rect.width,
        // Opening up is anchored by `bottom`, not a translateY(-100%): the
        // fade-in animation owns `transform` and would wipe the offset out.
        ...(above
          ? { bottom: window.innerHeight - rect.top + gap }
          : { top: rect.bottom + gap }),
        maxHeight: Math.max(120, Math.min(280, above ? aboveSpace : below)),
      })
    }
    place()
    // Capture: a scroll in any ancestor (the overlay's side column) moves the button.
    window.addEventListener('scroll', place, true)
    window.addEventListener('resize', place)
    return () => {
      window.removeEventListener('scroll', place, true)
      window.removeEventListener('resize', place)
    }
  }, [open])

  // Close on a press anywhere outside the button and the list.
  useEffect(() => {
    if (!open) return
    function onDown(e: MouseEvent) {
      const t = e.target as Node
      if (buttonRef.current?.contains(t) || listRef.current?.contains(t)) return
      setOpen(false)
    }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [open])

  // Keep the highlighted option in view as the keyboard moves it.
  useEffect(() => {
    if (open && active >= 0) document.getElementById(optionId(active))?.scrollIntoView({ block: 'nearest' })
  })

  function typeAhead(char: string) {
    const now = Date.now()
    const t = typed.current
    t.text = now - t.at > 600 ? char : t.text + char
    t.at = now
    const from = open ? active : selectedIndex
    // A repeated single letter cycles through matches; a longer string refines.
    const start = t.text.length === 1 ? from + 1 : Math.max(from, 0)
    for (let k = 0; k < options.length; k++) {
      const i = (start + k) % options.length
      const o = options[i]
      if (!o.disabled && o.label.toLowerCase().startsWith(t.text.toLowerCase())) return i
    }
    return -1
  }

  function onKeyDown(e: KeyboardEvent<HTMLButtonElement>) {
    if (disabled) return
    const k = e.key

    if (!open) {
      if (k === 'ArrowDown' || k === 'ArrowUp' || k === 'Enter' || k === ' ') {
        e.preventDefault()
        openList(k === 'ArrowUp' && selectedIndex < 0 ? lastEnabled(options) : undefined)
      } else if (k.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
        const i = typeAhead(k)
        if (i >= 0) openList(i)
      }
      return
    }

    switch (k) {
      case 'ArrowDown':
        e.preventDefault()
        setActive((i) => step(options, i, 1))
        break
      case 'ArrowUp':
        e.preventDefault()
        setActive((i) => step(options, i, -1))
        break
      case 'Home':
        e.preventDefault()
        setActive(firstEnabled(options))
        break
      case 'End':
        e.preventDefault()
        setActive(lastEnabled(options))
        break
      case 'Enter':
      case ' ':
        e.preventDefault()
        choose(active)
        break
      case 'Tab':
        choose(active)
        break
      case 'Escape':
        // preventDefault marks it handled, so an enclosing Overlay leaves it be.
        e.preventDefault()
        setOpen(false)
        break
      default:
        if (k.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
          const i = typeAhead(k)
          if (i >= 0) setActive(i)
        }
    }
  }

  return (
    <>
      <button
        ref={buttonRef}
        id={buttonId}
        type="button"
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-activedescendant={open && active >= 0 ? optionId(active) : undefined}
        disabled={disabled}
        onClick={() => (open ? setOpen(false) : openList())}
        onKeyDown={onKeyDown}
        className={cx(
          'flex w-full items-center gap-2 border bg-fill py-2 pr-2.5 pl-3 text-left text-sm outline-none transition disabled:opacity-50',
          !open && 'focus-visible:border-accent-line',
          open ? 'border-accent-line bg-inverse/[0.07]' : 'border-line hover:bg-fill-hover',
          aria['aria-invalid'] && 'border-danger-line',
          className,
        )}
        {...aria}
      >
        {selected?.leading && <span className="flex shrink-0 items-center">{selected.leading}</span>}
        <span className={cx('min-w-0 flex-1 truncate', selected ? 'text-fg' : 'text-fg-faint')}>
          {selected?.label ?? placeholder}
        </span>
        <ChevronDown
          size={14}
          strokeWidth={1.75}
          aria-hidden="true"
          className={cx('shrink-0 text-fg-faint transition-transform duration-200', open && 'rotate-180')}
        />
      </button>

      {open &&
        createPortal(
          <ul
            ref={listRef}
            id={listId}
            role="listbox"
            aria-labelledby={buttonId}
            tabIndex={-1}
            style={{
              position: 'fixed',
              left: position?.left ?? -9999,
              top: position ? position.top : -9999,
              bottom: position?.bottom,
              width: position?.width,
              maxHeight: position?.maxHeight,
            }}
            // Above dialogs (z-60): a Select inside an Overlay must open over it.
            className="fade-in z-70 overflow-y-auto border border-line-strong bg-canvas py-1 shadow-lg shadow-black/40"
            // Keep focus on the button; a click in the list would otherwise steal it.
            onMouseDown={(e) => e.preventDefault()}
          >
            {options.map((o, i) => {
              const isSelected = i === selectedIndex
              return (
                <li
                  key={o.value}
                  id={optionId(i)}
                  role="option"
                  aria-selected={isSelected}
                  aria-disabled={o.disabled || undefined}
                  onMouseMove={() => !o.disabled && active !== i && setActive(i)}
                  onClick={() => choose(i)}
                  className={cx(
                    'flex items-center gap-2 px-3 py-1.5 text-sm',
                    o.disabled ? 'cursor-not-allowed text-fg-dim' : 'cursor-pointer text-fg-secondary',
                    i === active && !o.disabled && 'bg-fill-hover text-fg',
                  )}
                >
                  {o.leading && <span className="flex shrink-0 items-center">{o.leading}</span>}
                  <span className="min-w-0 flex-1">
                    <span className="block truncate">{o.label}</span>
                    {o.description && (
                      <span className="block truncate text-[11px] text-fg-faint">{o.description}</span>
                    )}
                  </span>
                  <Check
                    size={14}
                    strokeWidth={2}
                    aria-hidden="true"
                    className={cx('shrink-0 text-accent', !isSelected && 'invisible')}
                  />
                </li>
              )
            })}
          </ul>,
          document.body,
        )}
    </>
  )
}

function step(options: SelectOption[], from: number, dir: 1 | -1) {
  for (let i = from + dir; i >= 0 && i < options.length; i += dir) {
    if (!options[i].disabled) return i
  }
  return from
}
function firstEnabled(options: SelectOption[]) {
  return options.findIndex((o) => !o.disabled)
}
function lastEnabled(options: SelectOption[]) {
  for (let i = options.length - 1; i >= 0; i--) if (!options[i].disabled) return i
  return -1
}
