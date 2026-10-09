import { useEffect, useRef, useState } from 'react'
import { Check, Pencil } from 'lucide-react'
import { cx } from '../../lib/cx'
import { Button } from './Button'
import { Markdown } from './Markdown'
import { TextAreaField } from './TextAreaField'

export interface MarkdownFieldProps {
  label: string
  value: string
  onChange: (value: string) => void
  placeholder?: string
  /** Shown muted in view mode when there's no text. */
  empty?: string
  rows?: number
  /** Start as a text box (a new item) rather than rendered markdown. */
  editing?: boolean
  className?: string
}

/**
 * Markdown text that reads rendered until you choose to edit it: Edit swaps
 * the view for a `TextAreaField` (focused, caret at the end), Done swaps it
 * back. The text is controlled, so edits go wherever `onChange` sends them,
 * whichever mode is showing.
 */
export function MarkdownField({
  label,
  value,
  onChange,
  placeholder,
  empty = 'Nothing yet',
  rows,
  editing: startEditing = false,
  className,
}: MarkdownFieldProps) {
  const [editing, setEditing] = useState(startEditing)
  // Only focus when Edit was clicked, not when the field starts in edit mode.
  const focusNext = useRef(false)
  const wrapRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!editing || !focusNext.current) return
    focusNext.current = false
    const box = wrapRef.current?.querySelector('textarea')
    if (!box) return
    box.focus()
    box.setSelectionRange(box.value.length, box.value.length)
  }, [editing])

  const toggle = (
    <Button
      size="sm"
      variant="ghost"
      notch="none"
      icon={editing ? Check : Pencil}
      aria-label={`${editing ? 'Done editing' : 'Edit'} ${label}`}
      onClick={() => {
        focusNext.current = !editing
        setEditing(!editing)
      }}
      className="-my-1.5"
    >
      {editing ? 'Done' : 'Edit'}
    </Button>
  )

  if (editing) {
    return (
      <div ref={wrapRef} className={className}>
        <TextAreaField
          label={label}
          value={value}
          onChange={onChange}
          placeholder={placeholder}
          rows={rows}
          labelAccessory={toggle}
        />
      </div>
    )
  }

  return (
    <section aria-label={label} className={cx('flex flex-col gap-1.5', className)}>
      <div className="flex items-center justify-between">
        <h3 className="text-xs font-medium uppercase tracking-wider text-fg-muted">{label}</h3>
        {toggle}
      </div>
      <div className="border border-line bg-canvas/60 px-3 py-2.5">
        {value.trim() ? <Markdown>{value}</Markdown> : <p className="text-sm text-fg-faint">{empty}</p>}
      </div>
    </section>
  )
}
