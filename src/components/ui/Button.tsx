import { LoaderCircle } from 'lucide-react'
import type { ButtonHTMLAttributes, ReactNode } from 'react'
import { cx } from '../../lib/cx'

export type ButtonVariant = 'secondary' | 'primary' | 'accent' | 'danger' | 'ghost'
export type ButtonSize = 'sm' | 'md' | 'lg'

/**
 * Every button recipe from STYLING.md in one place.
 *
 * - `secondary`: the default, hairline + faint fill.
 * - `primary`: the inverted solid; the strongest call to action on a screen.
 * - `accent`: translucent emerald fill + line ("I'm ready", "Connect").
 * - `danger`: destructive. Sits on the secondary base and only colours the
 *   text, tinting on hover, so it doesn't shout until you're on it.
 * - `ghost`: no chrome at rest; for inline actions beside other controls.
 *
 * Each sets `--notch-line` to its own border colour, so the chipped corner's
 * diagonal (the `notch` utility in index.css) reads as part of the border.
 */
const variants: Record<ButtonVariant, string> = {
  secondary: 'border border-line bg-fill text-fg hover:bg-fill-hover [--notch-line:var(--color-line)]',
  primary:
    'border border-line bg-inverse text-inverse-fg hover:bg-inverse-hover [--notch-line:var(--color-line)]',
  accent:
    'border border-accent-line bg-accent-fill text-accent hover:bg-accent/20 [--notch-line:var(--color-accent-line)]',
  danger:
    'border border-line bg-fill text-danger hover:border-danger-line hover:bg-danger-fill [--notch-line:var(--color-line)] hover:[--notch-line:var(--color-danger-line)]',
  ghost: 'border border-transparent text-fg-muted hover:bg-fill hover:text-fg [--notch-line:transparent]',
}

export type ButtonNotch = 'none' | 'sm' | 'md' | 'lg'

/** Leg length of the chipped bottom-right corner. `md` is the house default. */
const notches: Record<ButtonNotch, string | null> = {
  none: null,
  sm: 'notch [--notch:4px]',
  md: 'notch [--notch:7px]',
  lg: 'notch [--notch:10px]',
}

const sizes: Record<ButtonSize, string> = {
  sm: 'gap-1.5 px-3 py-1.5 text-xs',
  md: 'gap-2 px-4 py-2 text-sm',
  lg: 'gap-2 px-6 py-2.5 text-sm',
}

const iconSizes: Record<ButtonSize, number> = { sm: 14, md: 15, lg: 16 }

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant
  size?: ButtonSize
  /** A lucide icon (or any component taking `size`/`strokeWidth`) before the label. */
  icon?: React.ComponentType<{ size?: number; strokeWidth?: number; className?: string }>
  /** Swaps the icon for a spinner and disables the button. */
  loading?: boolean
  /** The 45� chip off the bottom-right corner. Leave at the default unless a layout needs otherwise. */
  notch?: ButtonNotch
  children?: ReactNode
}

export function Button({
  variant = 'secondary',
  size = 'md',
  icon: Icon,
  loading = false,
  notch = 'md',
  disabled,
  type = 'button',
  className,
  children,
  ...rest
}: ButtonProps) {
  const iconSize = iconSizes[size]
  return (
    <button
      type={type}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={cx(
        'inline-flex shrink-0 items-center justify-center font-medium transition duration-200 ease-out disabled:opacity-50',
        variants[variant],
        sizes[size],
        notches[notch],
        className,
      )}
      {...rest}
    >
      {loading ? (
        <LoaderCircle size={iconSize} strokeWidth={1.75} className="animate-spin" aria-hidden="true" />
      ) : (
        Icon && <Icon size={iconSize} strokeWidth={1.75} aria-hidden="true" />
      )}
      {children}
    </button>
  )
}
