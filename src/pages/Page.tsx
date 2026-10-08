import type { ReactNode } from 'react'
import { cx } from '../lib/cx'

/** The content column every page sits in. `wide` drops the max width (the board). */
export function Page({ wide, className, children }: { wide?: boolean; className?: string; children: ReactNode }) {
  return (
    <div className={cx('px-6 py-8', !wide && 'mx-auto max-w-6xl', className)}>{children}</div>
  )
}

export function PageHeader({
  title,
  description,
  actions,
}: {
  title: ReactNode
  description?: ReactNode
  actions?: ReactNode
}) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div className="min-w-0">
        <h1 className="heading text-2xl text-fg">{title}</h1>
        {description && <p className="mt-1 text-sm text-fg-muted">{description}</p>}
      </div>
      {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
    </div>
  )
}

/** A full-page message for a missing or unloadable thing. */
export function PageMessage({ title, children }: { title: ReactNode; children?: ReactNode }) {
  return (
    <div className="flex h-full flex-col items-center justify-center px-6 text-center">
      <h1 className="heading text-xl text-fg">{title}</h1>
      {children && <div className="mt-2 max-w-md text-sm text-fg-muted">{children}</div>}
    </div>
  )
}
