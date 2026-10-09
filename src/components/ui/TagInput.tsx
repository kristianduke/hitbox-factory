import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { X } from 'lucide-react'
import { cx } from '../../lib/cx'
import type { BadgeTone } from './Badge'
import { Field } from './Field'
import type { FieldChrome } from './Field'

export interface Tag {
  label: string
  tone?: BadgeTone
}

const tones: Record<BadgeTone, string> = {
  neutral: 'border-line bg-canvas/60 text-fg-muted',
  accent: 'border-accent-line bg-accent-fill text-accent',
  warn: 'border-warn-line bg-warn-fill text-warn',
  danger: 'border-danger-line bg-danger-fill text-danger',
}

/** The chip look, shared by a tag on the card and a tag in the suggestion list. */
const badge = 'border text-[10px] font-medium uppercase tracking-wider'

export interface TagInputProps extends FieldChrome {
  value: Tag[]
  onChange: (tags: Tag[]) => void
  /**
   * Known tags, offered as you type. Typing one of these (any case) adds it
   * with its tone and canonical spelling; anything else is added as neutral.
   */
  suggestions?: Tag[]
  placeholder?: string
  id?: string
}

/**
 * Tags as Badges with a remove button, and a text input after them.
 * Enter or comma adds; Backspace in an empty input removes the last tag.
 *
 * Suggestions are a WAI-ARIA combobox with a listbox popup. Focus never leaves
 * the input: the highlighted option is tracked with `aria-activedescendant`,
 * and the list is portalled to <body> and positioned against the field, so a
 * scrolling Overlay can't clip it. It opens on focus (an empty input offers
 * every unused tag) and narrows as you type.
 *
 * Keys: Down and Up move the highlight; Enter picks it, or adds the typed text
 * when nothing is highlighted; Escape closes the list (and only the list; an
 * Overlay around it stays open); Tab or blur closes it.
 */
export function TagInput({
  value,
  onChange,
  suggestions = [],
  placeholder = 'Add tag…',
  id,
  ...chrome
}: TagInputProps) {
  const [text, setText] = useState('')
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(-1)
  const frameRef = useRef<HTMLDivElement>(null)
  const listRef = useRef<HTMLUListElement>(null)
  const listId = useId()
  const optionId = (i: number) => `${listId}-opt-${i}`
  const [position, setPosition] = useState<{
    left: number
    width: number
    maxHeight: number
    /** Exactly one of these: `top` when opening down, `bottom` (from the viewport's foot) when opening up. */
    top?: number
    bottom?: number
  } | null>(null)

  const has = (label: string) => value.some((t) => t.label.toLowerCase() === label.toLowerCase())
  const query = text.trim().toLowerCase()
  const matches = suggestions.filter((s) => !has(s.label) && s.label.toLowerCase().includes(query))
  const showList = open && matches.length > 0

  function add(raw: string) {
    const label = raw.trim().replace(/,$/, '').trim()
    setText('')
    setOpen(false)
    setActive(-1)
    if (!label || has(label)) return
    const known = suggestions.find((s) => s.label.toLowerCase() === label.toLowerCase())
    onChange([...value, known ?? { label }])
  }

  function remove(label: string) {
    onChange(value.filter((t) => t.label !== label))
  }

  // Place the list under the field, or above it when there's more room there.
  useLayoutEffect(() => {
    if (!showList) return
    function place() {
      const rect = frameRef.current?.getBoundingClientRect()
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
        ...(above ? { bottom: window.innerHeight - rect.top + gap } : { top: rect.bottom + gap }),
        maxHeight: Math.max(120, Math.min(280, above ? aboveSpace : below)),
      })
    }
    place()
    // Capture: a scroll in any ancestor (the overlay's side column) moves the field.
    window.addEventListener('scroll', place, true)
    window.addEventListener('resize', place)
    return () => {
      window.removeEventListener('scroll', place, true)
      window.removeEventListener('resize', place)
    }
  }, [showList, matches.length, value.length])

  // Keep the highlighted option in view as the keyboard moves it.
  useEffect(() => {
    if (showList && active >= 0) document.getElementById(optionId(active))?.scrollIntoView({ block: 'nearest' })
  })

  return (
    <Field id={id} {...chrome}>
      {(control) => (
        <div
          ref={frameRef}
          className={cx(
            'flex flex-wrap items-center gap-1 border border-line bg-fill p-1.5 transition focus-within:border-accent-line focus-within:bg-inverse/[0.07]',
            Boolean(chrome.error) && 'border-danger-line',
          )}
        >
          {value.map((tag) => (
            <span
              key={tag.label}
              className={cx('inline-flex items-center gap-1 py-0.5 pr-0.5 pl-2', badge, tones[tag.tone ?? 'neutral'])}
            >
              {tag.label}
              <button
                type="button"
                onClick={() => remove(tag.label)}
                aria-label={`Remove ${tag.label}`}
                className="flex h-4 w-4 items-center justify-center opacity-70 transition hover:bg-fill-hover hover:opacity-100"
              >
                <X size={10} strokeWidth={2} aria-hidden="true" />
              </button>
            </span>
          ))}
          <input
            {...control}
            role="combobox"
            aria-autocomplete="list"
            aria-expanded={showList}
            aria-controls={showList ? listId : undefined}
            aria-activedescendant={showList && active >= 0 ? optionId(active) : undefined}
            value={text}
            placeholder={value.length ? undefined : placeholder}
            onChange={(e) => {
              const next = e.target.value
              if (next.endsWith(',')) return add(next)
              setText(next)
              setActive(-1)
              setOpen(true)
            }}
            onFocus={() => setOpen(true)}
            onClick={() => setOpen(true)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                // Enter adds a tag; it must never submit the surrounding form.
                e.preventDefault()
                add(showList && active >= 0 ? matches[active].label : text)
              } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                e.preventDefault()
                if (!showList) {
                  setOpen(true)
                  setActive(-1)
                } else if (e.key === 'ArrowDown') {
                  setActive((i) => Math.min(i + 1, matches.length - 1))
                } else {
                  setActive((i) => (i < 0 ? matches.length - 1 : Math.max(i - 1, 0)))
                }
              } else if (e.key === 'Escape' && showList) {
                // preventDefault marks it handled, so an enclosing Overlay leaves it be.
                e.preventDefault()
                setOpen(false)
              } else if (e.key === 'Backspace' && !text && value.length) {
                remove(value[value.length - 1].label)
              }
            }}
            onBlur={() => add(text)}
            className="min-w-16 flex-1 bg-transparent px-1.5 py-1 text-sm text-fg outline-none placeholder:text-fg-faint"
          />
          {showList &&
            createPortal(
              <ul
                ref={listRef}
                id={listId}
                role="listbox"
                aria-label="Suggestions"
                style={{
                  position: 'fixed',
                  left: position?.left ?? -9999,
                  top: position ? position.top : -9999,
                  bottom: position?.bottom,
                  width: position?.width,
                  maxHeight: position?.maxHeight,
                }}
                // Above dialogs (z-60): a list inside an Overlay must open over it.
                className="fade-in z-70 overflow-y-auto border border-line-strong bg-canvas py-1 shadow-lg shadow-black/40"
                // Keep focus in the input; a click in the list would otherwise steal it.
                onMouseDown={(e) => e.preventDefault()}
              >
                {matches.map((s, i) => (
                  <li
                    key={s.label}
                    id={optionId(i)}
                    role="option"
                    aria-selected={i === active}
                    onMouseMove={() => active !== i && setActive(i)}
                    onClick={() => add(s.label)}
                    className={cx('cursor-pointer px-3 py-1.5', i === active && 'bg-fill-hover')}
                  >
                    <span className={cx('inline-block px-2 py-0.5', badge, tones[s.tone ?? 'neutral'])}>
                      {s.label}
                    </span>
                  </li>
                ))}
              </ul>,
              document.body,
            )}
        </div>
      )}
    </Field>
  )
}
