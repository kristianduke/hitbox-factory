import type { ReactNode } from 'react'
import { cx } from '../../lib/cx'

export type BadgeTone = 'neutral' | 'accent' | 'warn' | 'danger'

const tones: Record<BadgeTone, string> = {
  neutral: 'border-line bg-canvas/60 text-fg-muted',
  accent: 'border-accent-line bg-accent-fill text-accent',
  warn: 'border-warn-line bg-warn-fill text-warn',
  danger: 'border-danger-line bg-danger-fill text-danger',
}

/** Rectangular, tiny, uppercase status pill: "Connected", "No audio", "Soon". */
export function Badge({
  tone = 'neutral',
  icon: Icon,
  className,
  children,
}: {
  tone?: BadgeTone
  icon?: React.ComponentType<{ size?: number; strokeWidth?: number }>
  className?: string
  children: ReactNode
}) {
  return (
    <span
      className={cx(
        'inline-flex items-center gap-1 border px-2 py-0.5 text-[10px] font-medium uppercase tracking-wider',
        tones[tone],
        className,
      )}
    >
      {Icon && <Icon size={11} strokeWidth={2} />}
      {children}
    </span>
  )
}

/** A round status dot, one of the few things the house rounds. */
export function StatusDot({ tone = 'accent', label }: { tone?: BadgeTone; label?: string }) {
  const colour = {
    neutral: 'bg-fg-faint',
    accent: 'bg-accent',
    warn: 'bg-warn',
    danger: 'bg-danger',
  }[tone]
  return (
    <span
      role={label ? 'status' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      className={cx('inline-block h-2 w-2 shrink-0 rounded-full', colour)}
    />
  )
}
