import type { ReactNode } from 'react'
import { cx } from '../../lib/cx'

/**
 * The switch: a 24×44 track with a square 16px knob, square because the house
 * rounds nothing except avatars and status dots. ThemeToggle uses the same one.
 */
export function Toggle({
  checked,
  onChange,
  label,
  disabled,
  title,
}: {
  checked: boolean
  onChange: (checked: boolean) => void
  /** Accessible name; the visible label usually lives in a `SettingRow`. */
  label: string
  disabled?: boolean
  title?: string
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
        'flex h-6 w-11 shrink-0 items-center border p-0.5 transition disabled:opacity-50',
        checked ? 'border-accent-line bg-accent-fill' : 'border-line bg-fill',
      )}
    >
      <span
        className={cx(
          'h-4 w-4 transition-transform',
          checked ? 'translate-x-5 bg-accent' : 'translate-x-0 bg-fg-faint',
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
