import type { ReactNode } from 'react'
import { cx } from '../../lib/cx'

/** The recurring small-caps label over a group of controls or a list. */
export function SectionLabel({ className, children }: { className?: string; children: ReactNode }) {
  return (
    <p className={cx('text-xs font-medium uppercase tracking-wider text-fg-muted', className)}>
      {children}
    </p>
  )
}
