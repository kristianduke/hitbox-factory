import { useState } from 'react'
import { Plus, X } from 'lucide-react'
import { cx } from '../../lib/cx'
import { Checkbox } from './Checkbox'

export interface ChecklistItem {
  id: string
  text: string
  done: boolean
}

/**
 * A controlled checklist: tick, remove, and add items from the input at the
 * foot (Enter adds and keeps the input focused for the next one).
 *
 * Fits straight into an `OverlaySection`, `ChecklistProgress` is made for its
 * `actions` slot.
 */
export function Checklist({
  items,
  onChange,
  placeholder = 'Add an item…',
  disabled,
}: {
  items: ChecklistItem[]
  onChange: (items: ChecklistItem[]) => void
  placeholder?: string
  disabled?: boolean
}) {
  const [text, setText] = useState('')

  function add() {
    const t = text.trim()
    if (!t) return
    onChange([...items, { id: newId(), text: t, done: false }])
    setText('')
  }

  return (
    <div className="flex flex-col">
      {items.length > 0 && (
        <ul className="flex flex-col">
          {items.map((item) => (
            <li
              key={item.id}
              className="group/item -mx-2 flex items-center gap-2 px-2 py-1 transition-colors hover:bg-fill"
            >
              <Checkbox
                checked={item.done}
                disabled={disabled}
                onChange={(done) => onChange(items.map((i) => (i.id === item.id ? { ...i, done } : i)))}
                label={<span className={cx(item.done && 'line-through decoration-fg-dim')}>{item.text}</span>}
                className="flex-1"
              />
              {!disabled && (
                <button
                  type="button"
                  aria-label={`Remove “${item.text}”`}
                  onClick={() => onChange(items.filter((i) => i.id !== item.id))}
                  className="flex h-6 w-6 shrink-0 items-center justify-center text-fg-faint opacity-0 transition group-hover/item:opacity-100 hover:text-danger focus-visible:opacity-100"
                >
                  <X size={13} strokeWidth={1.75} aria-hidden="true" />
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {!disabled && (
        <div className="mt-1 flex items-center gap-2.5 border-t border-dashed border-line pt-2">
          <Plus size={14} strokeWidth={1.75} aria-hidden="true" className="shrink-0 text-fg-faint" />
          <input
            aria-label="New checklist item"
            value={text}
            placeholder={placeholder}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              // Plain Enter adds; Ctrl/⌘+Enter is left to bubble (the card editor saves on it).
              if (e.key === 'Enter' && !e.ctrlKey && !e.metaKey) {
                e.preventDefault()
                add()
              }
            }}
            className="min-w-0 flex-1 bg-transparent py-1 text-sm text-fg outline-none placeholder:text-fg-faint"
          />
        </div>
      )}
    </div>
  )
}

/** `3 / 5` with a thin bar, for the heading of whatever holds a Checklist. */
export function ChecklistProgress({ items }: { items: ChecklistItem[] }) {
  if (items.length === 0) return null
  const done = items.filter((i) => i.done).length
  const complete = done === items.length
  return (
    <span className="flex items-center gap-2">
      <span aria-hidden="true" className="h-1 w-16 bg-fill">
        <span
          className={cx('block h-full transition-[width] duration-300', complete ? 'bg-accent' : 'bg-fg-faint')}
          style={{ width: `${(done / items.length) * 100}%` }}
        />
      </span>
      <span className={cx('font-mono text-[11px]', complete ? 'text-accent' : 'text-fg-faint')}>
        {done} / {items.length}
      </span>
    </span>
  )
}

let seq = 0
function newId() {
  return `item-${Date.now().toString(36)}-${(seq++).toString(36)}`
}
