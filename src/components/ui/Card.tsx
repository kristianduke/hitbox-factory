import type { HTMLAttributes, ReactNode } from 'react'
import { cx } from '../../lib/cx'

export interface CardProps extends Omit<HTMLAttributes<HTMLElement>, 'title'> {
  title?: ReactNode
  description?: ReactNode
  /** Right-aligned on the title row, a button, a badge. */
  actions?: ReactNode
  /** `glass` is for panels floating over content (menus, sign-in): more opaque, blurred, shadowed. */
  surface?: 'card' | 'glass'
}

/**
 * The base container: square, hairline, translucent canvas. Content starts
 * `mt-6` below the heading block so cards share one vertical rhythm.
 */
export function Card({
  title,
  description,
  actions,
  surface = 'card',
  className,
  children,
  ...rest
}: CardProps) {
  const hasHeader = title || description || actions
  return (
    <section
      className={cx(
        'border border-line p-6 sm:p-8',
        surface === 'card'
          ? 'bg-canvas/60'
          : 'bg-canvas/80 shadow-lg shadow-black/40 backdrop-blur-md',
        className,
      )}
      {...rest}
    >
      {hasHeader && (
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            {title && <h2 className="heading text-lg text-fg">{title}</h2>}
            {description && <p className="mt-1 text-sm text-fg-muted">{description}</p>}
          </div>
          {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
        </div>
      )}
      {children && <div className={hasHeader ? 'mt-6' : undefined}>{children}</div>}
    </section>
  )
}
