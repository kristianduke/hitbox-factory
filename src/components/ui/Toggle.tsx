import type { ReactNode } from 'react'
import { cx } from '../../lib/cx'

/**
 * The switch: a 24×44 track with a square 16px knob, square because the house
 * rounds nothing except avatars and status dots. ThemeToggle uses the same one.
 * `sm` is a 16×28 one, to sit on a line of small text such as a column header.
 */
export function Toggle({
  checked,
  onChange,
  label,
  disabled,
  title,
  size = 'md',
}: {
  checked: boolean
  onChange: (checked: boolean) => void
  /** Accessible name; the visible label usually lives in a `SettingRow`. */
  label: string
  disabled?: boolean
  title?: string
  size?: 'md' | 'sm'
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      title={title}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cx(
        'flex shrink-0 items-center border p-0.5 transition disabled:opacity-50',
        size === 'sm' ? 'h-4 w-7' : 'h-6 w-11',
        checked ? 'border-accent-line bg-accent-fill' : 'border-line bg-fill',
      )}
    >
      <span
        className={cx(
          'transition-transform',
          size === 'sm' ? 'h-2.5 w-2.5' : 'h-4 w-4',
          checked ? cx(size === 'sm' ? 'translate-x-3' : 'translate-x-5', 'bg-accent') : 'translate-x-0 bg-fg-faint',
        )}
      />
    </button>
  )
}

/** A label + hint on the left, a control on the right. The unit of every settings card. */
export function SettingRow({
  label,
  hint,
  children,
}: {
  label: string
  hint?: string
  children: ReactNode
}) {
  return (
    <div className="flex items-center justify-between gap-4">
      <div className="min-w-0">
        <p className="text-xs text-fg-secondary">{label}</p>
        {hint && <p className="text-[11px] text-fg-faint">{hint}</p>}
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  )
}
