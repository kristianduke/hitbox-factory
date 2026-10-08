import { useId } from 'react'
import type { ReactNode } from 'react'
import { cx } from '../../lib/cx'

/** Shared input styling: square, hairline, emerald focus. Use on bare `<input>`/`<textarea>`s too. */
export const fieldClass =
  'w-full border border-line bg-fill px-3 py-2.5 text-sm text-fg outline-none transition placeholder:text-fg-faint focus:border-accent-line focus:bg-inverse/[0.07] disabled:opacity-50'

export type FieldIcon = React.ComponentType<{ className?: string }>

export interface FieldChrome {
  label: string
  /** Small icon before the label, e.g. Mail or Lock. */
  icon?: FieldIcon
  hint?: ReactNode
  error?: ReactNode
  /** Right-aligned on the label row, e.g. a "Forgot?" link. */
  labelAccessory?: ReactNode
  className?: string
}

/** What a control inside `Field` needs to wire itself to the label and messages. */
export interface FieldControlProps {
  id: string
  'aria-invalid'?: true
  'aria-describedby'?: string
}

/**
 * Label, hint and error around any control, the frame every `*Field` shares,
 * so they line up in a form whatever's inside.
 *
 * `children` is a function that receives the ids to spread onto the control.
 */
export function Field({
  label,
  icon: Icon,
  hint,
  error,
  labelAccessory,
  className,
  id,
  children,
}: FieldChrome & { id?: string; children: (control: FieldControlProps) => ReactNode }) {
  const autoId = useId()
  const controlId = id ?? autoId
  const describedBy = error ? `${controlId}-error` : hint ? `${controlId}-hint` : undefined

  return (
    <div className={cx('flex flex-col gap-1.5', className)}>
      <div className="flex items-center justify-between">
        <label
          htmlFor={controlId}
          className="flex items-center gap-1.5 text-xs font-medium uppercase tracking-wider text-fg-muted"
        >
          {Icon && <Icon className="h-3.5 w-3.5" aria-hidden="true" />}
          {label}
        </label>
        {labelAccessory}
      </div>

      {children({
        id: controlId,
        'aria-invalid': error ? true : undefined,
        'aria-describedby': describedBy,
      })}

      {error ? (
        <p id={`${controlId}-error`} className="text-xs text-danger">
          {error}
        </p>
      ) : (
        hint && (
          <p id={`${controlId}-hint`} className="text-[11px] text-fg-faint">
            {hint}
          </p>
        )
      )}
    </div>
  )
}
