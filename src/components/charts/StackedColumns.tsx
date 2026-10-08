import { useId, useState } from 'react'
import { cx } from '../../lib/cx'

export interface Series {
  id: string
  label: string
  /** A CSS colour: a `var(--color-series-n)` token, so it themes. */
  color: string
}

export interface Column {
  key: string
  /** Axis label (short) and tooltip title (long). */
  label: string
  title: string
  values: Record<string, number>
}

/**
 * Columns stacked by series: daily cost by model, say. Built to the dataviz
 * spec: ≤24px columns growing from one baseline, a 2px surface gap between
 * segments, a legend (always, for 2+ series), hairline gridlines at clean
 * ticks, and a hover/focus tooltip per column (values first, line keys).
 * `table` switches to the same numbers as a table, the view that doesn't
 * depend on telling colours apart.
 *
 * Corners stay square: the house style rounds nothing but avatars and dots.
 */
export function StackedColumns({
  columns,
  series,
  format,
  height = 200,
  table = false,
  label,
}: {
  columns: Column[]
  series: Series[]
  format: (n: number) => string
  height?: number
  table?: boolean
  /** Accessible name for the chart. */
  label: string
}) {
  const [active, setActive] = useState<number | null>(null)
  const tipId = useId()
  const totals = columns.map((c) => series.reduce((s, x) => s + (c.values[x.id] ?? 0), 0))
  const max = niceMax(Math.max(0, ...totals))
  const ticks = [0, max / 2, max]
  // Only series that appear somewhere earn a legend entry.
  const present = series.filter((s) => columns.some((c) => (c.values[s.id] ?? 0) > 0))

  if (table) {
    return (
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-left text-xs tabular-nums">
          <caption className="sr-only">{label}</caption>
          <thead>
            <tr className="text-fg-faint">
              <th className="border-b border-line py-1.5 pr-3 font-medium">Day</th>
              {present.map((s) => (
                <th key={s.id} className="border-b border-line px-3 py-1.5 text-right font-medium">
                  {s.label}
                </th>
              ))}
              <th className="border-b border-line py-1.5 pl-3 text-right font-medium">Total</th>
            </tr>
          </thead>
          <tbody>
            {columns.map((c, i) => (
              <tr key={c.key} className="text-fg-secondary">
                <td className="border-b border-line py-1 pr-3">{c.title}</td>
                {present.map((s) => (
                  <td key={s.id} className="border-b border-line px-3 py-1 text-right">
                    {c.values[s.id] ? format(c.values[s.id]) : '-'}
                  </td>
                ))}
                <td className="border-b border-line py-1 pl-3 text-right text-fg">{format(totals[i])}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    )
  }

  return (
    <figure aria-label={label} className="flex flex-col gap-3">
      {present.length > 1 && (
        <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-fg-secondary" aria-label="Legend">
          {present.map((s) => (
            <li key={s.id} className="flex items-center gap-1.5">
              <span aria-hidden="true" className="h-2.5 w-2.5" style={{ background: s.color }} />
              {s.label}
            </li>
          ))}
        </ul>
      )}

      <div className="flex gap-2">
        {/* Y axis: clean ticks, muted text. */}
        <div className="relative w-12 shrink-0 text-right font-mono text-[10px] text-fg-faint" style={{ height }}>
          {ticks.map((t) => (
            <span key={t} className="absolute right-0 -translate-y-1/2" style={{ top: `${(1 - t / max) * 100}%` }}>
              {format(t)}
            </span>
          ))}
        </div>

        <div className="relative min-w-0 flex-1">
          {/* Hairline gridlines, recessive. */}
          <div className="pointer-events-none absolute inset-x-0 top-0" style={{ height }} aria-hidden="true">
            {ticks.map((t) => (
              <div
                key={t}
                className={cx('absolute inset-x-0 h-px', t === 0 ? 'bg-line-strong' : 'bg-line')}
                style={{ top: `${(1 - t / max) * 100}%` }}
              />
            ))}
          </div>

          <div className="relative flex items-end" style={{ height }}>
            {columns.map((c, i) => {
              const segs = series.filter((s) => (c.values[s.id] ?? 0) > 0)
              return (
                <button
                  key={c.key}
                  type="button"
                  aria-describedby={active === i ? tipId : undefined}
                  aria-label={`${c.title}: ${format(totals[i])}`}
                  onPointerEnter={() => setActive(i)}
                  onPointerLeave={() => setActive((a) => (a === i ? null : a))}
                  onFocus={() => setActive(i)}
                  onBlur={() => setActive((a) => (a === i ? null : a))}
                  // The whole band is the hit target, not just the painted bar.
                  className="group relative flex h-full min-w-0 flex-1 cursor-default items-end justify-center outline-none"
                >
                  <span
                    className={cx(
                      'flex w-full max-w-6 flex-col-reverse gap-[2px] transition-opacity',
                      active !== null && active !== i && 'opacity-50',
                      'group-focus-visible:outline-1 group-focus-visible:outline-offset-2 group-focus-visible:outline-accent',
                    )}
                    style={{ height: `${(totals[i] / max) * 100}%` }}
                  >
                    {segs.map((s) => (
                      <span
                        key={s.id}
                        className="block w-full"
                        style={{ flexGrow: c.values[s.id], flexBasis: 0, background: s.color, minHeight: 1 }}
                      />
                    ))}
                  </span>
                </button>
              )
            })}
          </div>

          {/* X labels: thinned so they never collide. */}
          <div className="mt-1 flex font-mono text-[10px] text-fg-faint" aria-hidden="true">
            {columns.map((c, i) => (
              <span key={c.key} className="min-w-0 flex-1 text-center">
                {i % labelEvery(columns.length) === 0 ? c.label : ''}
              </span>
            ))}
          </div>

          {active !== null && (
            <div
              id={tipId}
              role="tooltip"
              className="pointer-events-none absolute z-10 min-w-36 -translate-x-1/2 border border-line-strong bg-canvas px-3 py-2 text-xs shadow-lg shadow-black/40"
              style={{
                left: `clamp(4.5rem, ${((active + 0.5) / columns.length) * 100}%, calc(100% - 4.5rem))`,
                bottom: height + 8 - (totals[active] / max) * height,
              }}
            >
              <p className="text-sm font-semibold text-fg">{format(totals[active])}</p>
              <p className="mb-1 text-[11px] text-fg-faint">{columns[active].title}</p>
              {series
                .filter((s) => (columns[active].values[s.id] ?? 0) > 0)
                .map((s) => (
                  <p key={s.id} className="flex items-center gap-2 text-fg-secondary">
                    <span aria-hidden="true" className="h-0.5 w-3" style={{ background: s.color }} />
                    <span className="flex-1">{s.label}</span>
                    <span className="font-mono text-fg">{format(columns[active].values[s.id])}</span>
                  </p>
                ))}
            </div>
          )}
        </div>
      </div>
    </figure>
  )
}

/** A clean axis maximum: 1, 2, 2.5 or 5 × a power of ten, just above `n`. */
export function niceMax(n: number): number {
  if (n <= 0) return 1
  const p = 10 ** Math.floor(Math.log10(n))
  for (const m of [1, 2, 2.5, 5, 10]) if (n <= m * p) return m * p
  return 10 * p
}

const labelEvery = (n: number) => (n <= 10 ? 1 : n <= 31 ? 5 : n <= 60 ? 10 : 15)
