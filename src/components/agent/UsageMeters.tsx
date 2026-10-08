import type { RateLimit, UsageWindow } from '../../bindings'
import { cx } from '../../lib/cx'

/**
 * The subscription's usage windows, from Claude Code at launch and during runs:
 * the rolling 5-hour window and the weekly one. Bars warn past 75%.
 */
export function UsageMeters({ limit, className }: { limit: RateLimit | null; className?: string }) {
  if (!limit || (!limit.fiveHour && !limit.sevenDay)) {
    return <p className={cx('text-xs text-fg-faint', className)}>No plan usage yet.</p>
  }
  return (
    <div className={cx('flex flex-col gap-3', className)}>
      {limit.fiveHour && <Meter label="5-hour window" window={limit.fiveHour} />}
      {limit.sevenDay && <Meter label="This week" window={limit.sevenDay} />}
    </div>
  )
}

function Meter({ label, window: w }: { label: string; window: UsageWindow }) {
  const pct = Math.round(Math.min(1, Math.max(0, w.utilization)) * 100)
  const hot = pct >= 75
  return (
    <div>
      <div className="flex items-baseline justify-between gap-3 text-xs">
        <span className="text-fg-secondary">{label}</span>
        <span className={cx('font-mono', hot ? 'text-warn' : 'text-fg-muted')}>{pct}%</span>
      </div>
      <div
        role="meter"
        aria-label={label}
        aria-valuenow={pct}
        aria-valuemin={0}
        aria-valuemax={100}
        className="mt-1 h-1.5 bg-fill"
      >
        <div className={cx('h-full transition-[width] duration-500', hot ? 'bg-warn' : 'bg-accent')} style={{ width: `${pct}%` }} />
      </div>
      {w.resetsAt > 0 && <p className="mt-1 text-[11px] text-fg-faint">Resets {formatReset(w.resetsAt * 1000)}</p>}
    </div>
  )
}

function formatReset(ms: number) {
  const d = new Date(ms)
  const sameDay = d.toDateString() === new Date().toDateString()
  return sameDay
    ? `at ${d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}`
    : d.toLocaleString(undefined, { weekday: 'short', hour: 'numeric', minute: '2-digit' })
}
