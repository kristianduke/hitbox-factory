import { useId, useState } from 'react'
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
 * Suggestions are a native <datalist>, keyboard and screen reader correct.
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
  const listId = useId()
  const has = (label: string) => value.some((t) => t.label.toLowerCase() === label.toLowerCase())

  function add(raw: string) {
    const label = raw.trim().replace(/,$/, '').trim()
    if (!label || has(label)) return setText('')
    const known = suggestions.find((s) => s.label.toLowerCase() === label.toLowerCase())
    onChange([...value, known ?? { label }])
    setText('')
  }

  function remove(label: string) {
    onChange(value.filter((t) => t.label !== label))
  }

  return (
    <Field id={id} {...chrome}>
      {(control) => (
        <div
          className={cx(
            'flex flex-wrap items-center gap-1 border border-line bg-fill p-1.5 transition focus-within:border-accent-line focus-within:bg-inverse/[0.07]',
            Boolean(chrome.error) && 'border-danger-line',
          )}
        >
          {value.map((tag) => (
            <span
              key={tag.label}
              className={cx(
                'inline-flex items-center gap-1 border py-0.5 pr-0.5 pl-2 text-[10px] font-medium uppercase tracking-wider',
                tones[tag.tone ?? 'neutral'],
              )}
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
            list={suggestions.length ? listId : undefined}
            value={text}
            placeholder={value.length ? undefined : placeholder}
            onChange={(e) => {
              // A typed comma commits; so does picking a datalist entry, which
              // arrives as a whole-value change rather than keystrokes.
              const next = e.target.value
              if (next.endsWith(',')) add(next)
              else if (suggestions.some((s) => s.label === next) && next.length - text.length > 1)
                add(next)
              else setText(next)
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                // Enter adds a tag; it must never submit the surrounding form.
                e.preventDefault()
                add(text)
              } else if (e.key === 'Backspace' && !text && value.length) {
                remove(value[value.length - 1].label)
              }
            }}
            onBlur={() => add(text)}
            // Chromium marks datalist inputs with a ▼ (its own stylesheet pins it with
            // !important, hence ours); suggestions appear as you type anyway.
            className="min-w-16 flex-1 bg-transparent px-1.5 py-1 text-sm text-fg outline-none placeholder:text-fg-faint [&::-webkit-calendar-picker-indicator]:hidden!"
          />
          {suggestions.length > 0 && (
            <datalist id={listId}>
              {suggestions
                .filter((s) => !has(s.label))
                .map((s) => (
                  <option key={s.label} value={s.label} />
                ))}
            </datalist>
          )}
        </div>
      )}
    </Field>
  )
}
