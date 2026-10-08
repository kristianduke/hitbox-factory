import { cx } from '../../lib/cx'

export interface RankedItem {
  key: string
  label: string
  /** A second line under the label (a project name, a code). */
  detail?: string
  value: number
  /** The item's own colour when it's an entity with one (a model), colour follows identity. */
  color?: string
}

/**
 * Horizontal bars, largest first: "what cost the most". One series, so no
 * legend: the section title says what's plotted. The value sits at the bar's
 * tip in text ink (never the bar colour); bars cap at 12px thick and grow
 * from a shared left baseline.
 */
export function RankedBars({
  items,
  format,
  color = 'var(--color-series-1)',
  max: limit = 8,
  className,
}: {
  items: RankedItem[]
  format: (n: number) => string
  color?: string
  /** Show this many; the rest fold into "Other". */
  max?: number
  className?: string
}) {
  const sorted = [...items].sort((a, b) => b.value - a.value)
  const shown = sorted.slice(0, limit)
  const rest = sorted.slice(limit)
  if (rest.length) shown.push({ key: '__other', label: `Other (${rest.length})`, value: rest.reduce((s, i) => s + i.value, 0) })
  const top = Math.max(0, ...shown.map((i) => i.value)) || 1

  if (shown.length === 0) return <p className="text-xs text-fg-faint">Nothing yet.</p>

  return (
    <ul className={cx('flex flex-col gap-2.5', className)}>
      {shown.map((i) => (
        <li key={i.key} className="grid grid-cols-[minmax(0,10rem)_1fr] items-center gap-3 text-xs">
          <span className="min-w-0">
            <span className="block truncate text-fg-secondary" title={i.label}>
              {i.label}
            </span>
            {i.detail && <span className="block truncate text-[11px] text-fg-faint">{i.detail}</span>}
          </span>
          <span className="flex min-w-0 items-center gap-2">
            <span
              className="h-3 shrink-0"
              style={{ width: `calc((100% - 4.5rem) * ${i.value / top})`, minWidth: i.value > 0 ? 2 : 0, background: i.key === '__other' ? 'var(--color-series-other)' : (i.color ?? color) }}
            />
            <span className="shrink-0 font-mono text-fg">{format(i.value)}</span>
          </span>
        </li>
      ))}
    </ul>
  )
}
