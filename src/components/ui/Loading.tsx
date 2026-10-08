import { LoaderCircle } from 'lucide-react'
import { cx } from '../../lib/cx'

/**
 * A placeholder in the shape of the thing that's coming. Pass the same sizing
 * classes the real element uses, so its arrival is a fill-in rather than a reflow.
 */
export function Skeleton({ className }: { className?: string }) {
  return <div aria-hidden="true" className={cx('animate-pulse bg-fill', className)} />
}

/** For waits with nothing to reserve space for. Fades in so fast loads don't flash it. */
export function Spinner({ label }: { label?: string }) {
  return (
    <div
      role="status"
      className="fade-in flex items-center justify-center gap-2.5 text-sm text-fg-muted"
    >
      <LoaderCircle size={16} strokeWidth={1.75} className="animate-spin text-fg-faint" />
      {label ?? <span className="sr-only">Loading</span>}
    </div>
  )
}
