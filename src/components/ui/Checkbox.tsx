import { Check } from 'lucide-react'
import type { ReactNode } from 'react'
import { cx } from '../../lib/cx'

/**
 * A square checkbox: a real <input type="checkbox"> underneath, so forms,
 * keyboard (Space) and screen readers get native behaviour; only the box is drawn.
 */
export function Checkbox({
  checked,
  onChange,
  label,
  disabled,
  className,
}: {
  checked: boolean
  onChange: (checked: boolean) => void
  /** Visible label. Pass a string for the accessible name even if you style it yourself. */
  label: ReactNode
  disabled?: boolean
  className?: string
}) {
  return (
    <label
      className={cx(
        'group inline-flex min-w-0 items-center gap-2.5 text-sm',
        disabled ? 'cursor-not-allowed opacity-50' : 'cursor-pointer',
        className,
      )}
    >
      <span className="relative flex shrink-0">
        <input
          type="checkbox"
          checked={checked}
          disabled={disabled}
          onChange={(e) => onChange(e.target.checked)}
          className="peer absolute inset-0 m-0 cursor-[inherit] opacity-0"
        />
        <span
          aria-hidden="true"
          className={cx(
            'flex h-4 w-4 items-center justify-center border transition peer-focus-visible:ring-1 peer-focus-visible:ring-accent-line',
            checked
              ? 'border-accent-line bg-accent-fill text-accent'
              : 'border-line-strong bg-fill group-hover:border-fg-faint',
          )}
        >
          {checked && <Check size={12} strokeWidth={2.5} />}
        </span>
      </span>
      <span className={cx('min-w-0', checked ? 'text-fg-muted' : 'text-fg-secondary')}>{label}</span>
    </label>
  )
}
