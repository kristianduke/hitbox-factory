import type { ButtonHTMLAttributes } from 'react'
import { cx } from '../../lib/cx'

export interface IconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  /** Required: an icon-only button has no other accessible name. Also shown as the tooltip. */
  label: string
  icon: React.ComponentType<{ size?: number; strokeWidth?: number; className?: string }>
  /** `boxed` is the square hairline control (steppers, toggles); `bare` is chrome-less, for bars and rails. */
  variant?: 'boxed' | 'bare'
  size?: 'sm' | 'md'
  /** Pressed/selected state, e.g. the active tool on a rail. */
  active?: boolean
}

export function IconButton({
  label,
  icon: Icon,
  variant = 'boxed',
  size = 'md',
  active = false,
  type = 'button',
  className,
  ...rest
}: IconButtonProps) {
  return (
    <button
      type={type}
      aria-label={label}
      title={label}
      aria-pressed={active || undefined}
      className={cx(
        'flex shrink-0 items-center justify-center transition duration-200 ease-out disabled:opacity-50',
        size === 'sm' ? 'h-8 w-8' : 'h-9 w-9',
        variant === 'boxed' && 'border',
        active
          ? 'border-accent-line bg-accent-fill text-accent'
          : variant === 'boxed'
            ? 'border-line bg-fill text-fg-muted hover:bg-fill-hover hover:text-fg'
            : 'text-fg-muted hover:bg-fill-hover hover:text-fg',
        className,
      )}
      {...rest}
    >
      <Icon size={size === 'sm' ? 14 : 16} strokeWidth={1.75} aria-hidden="true" />
    </button>
  )
}
