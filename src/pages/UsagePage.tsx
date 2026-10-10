import { useMemo, useState } from 'react'
import { Table2 } from 'lucide-react'
import { useProjects } from '../api/queries'
import { useRateLimit, useUsageRecords } from '../api/runs'
import type { UsageRecord } from '../bindings'
import { formatCost, formatTokens } from '../components/agent/format'
import { UsageMeters } from '../components/agent/UsageMeters'
import { RankedBars } from '../components/charts/RankedBars'
import { StackedColumns } from '../components/charts/StackedColumns'
import type { Column, Series } from '../components/charts/StackedColumns'
import { Button } from '../components/ui/Button'
import { Card } from '../components/ui/Card'
import { Select } from '../components/ui/Select'
import { modelLabel } from '../domain'
import { cx } from '../lib/cx'
import { Page, PageHeader } from './Page'

const RANGES = [
  { value: '7', label: 'Last 7 days' },
  { value: '30', label: 'Last 30 days' },
  { value: '90', label: 'Last 90 days' },
]

/** Models keep their colour whatever's filtered: colour follows the entity. */
const MODEL_SERIES: Series[] = [
  { id: 'fable', label: 'Fable', color: 'var(--color-series-1)' },
  { id: 'opus', label: 'Opus', color: 'var(--color-series-2)' },
  { id: 'sonnet', label: 'Sonnet', color: 'var(--color-series-3)' },
  { id: 'haiku', label: 'Haiku', color: 'var(--color-series-4)' },
  { id: 'other', label: 'Other', color: 'var(--color-series-other)' },
]
/** `claude-opus-5-5`, `opus` → `opus`. */
const family = (model: string) => MODEL_SERIES.find((s) => s.id !== 'other' && model.includes(s.id))?.id ?? 'other'

/**
 * What agents have cost: the period's total, cost per day by model, which
 * projects and cards it went on, and the subscription's live usage windows.
 * One filter row scopes everything below it.
 */
export function UsagePage() {
  const [range, setRange] = useState('30')
  const [projectId, setProjectId] = useState('all')
  const [asTable, setAsTable] = useState(false)
  const days = Number(range)
  // Midnight `days - 1` days ago, local time: "last 7 days" includes today.
  const since = useMemo(() => {
    const d = new Date()
    d.setHours(0, 0, 0, 0)
    d.setDate(d.getDate() - (days - 1))
    return d.getTime()
  }, [days])

  const usage = useUsageRecords(since)
  const projects = useProjects()
  const rate = useRateLimit()
  const projectName = (id: string) => projects.data?.find((p) => p.id === id)?.name ?? '-'
  const anySubscription = (projects.data ?? []).some((p) => p.billing === 'subscription')

  const records = useMemo(
    () => (usage.data ?? []).filter((r) => projectId === 'all' || r.projectId === projectId),
    [usage.data, projectId],
  )
  const view = useMemo(() => summarise(records, since, days), [records, since, days])

  return (
    <Page>
      <PageHeader title="Usage" />

      {/* One row, above everything it scopes. */}
      <div className="mb-6 flex flex-wrap items-center gap-2">
        <div className="w-44">
          <Select value={range} onChange={setRange} options={RANGES} aria-label="Date range" />
        </div>
        <div className="w-56">
          <Select
            value={projectId}
            onChange={setProjectId}
            aria-label="Project"
            options={[{ value: 'all', label: 'All projects' }, ...(projects.data ?? []).map((p) => ({ value: p.id, label: p.name }))]}
          />
        </div>
      </div>

      {/* Refetch keeps the frame: the last numbers stay, dimmed, until the new ones land. */}
      <div className={cx('flex flex-col gap-4 transition-opacity', usage.isFetching && usage.data && 'opacity-60')}>
        <div className="grid gap-4 md:grid-cols-[1fr_1fr_1fr_1fr]">
          <Card className="md:col-span-1" aria-label="Spend">
            <p className="text-xs text-fg-muted">Spend</p>
            {/* The view's one hero figure. */}
            <p className="mt-1 text-5xl font-semibold text-fg">{formatCost(view.cost)}</p>
            {anySubscription && <p className="mt-2 text-[11px] text-fg-faint">Subscription runs count at API-equivalent prices.</p>}
          </Card>
          <Stat label="Runs" value={view.runs.toLocaleString()} sub={view.runs ? `${formatCost(view.cost / view.runs)} on average` : undefined} />
          <Stat label="Tokens in" value={formatTokens(view.tokensIn)} sub="Including cached context" />
          <Stat label="Tokens out" value={formatTokens(view.tokensOut)} />
        </div>

        <Card
          title="Cost by day"
          description="Stacked by model."
          actions={
            <Button size="sm" variant="ghost" notch="none" icon={Table2} onClick={() => setAsTable((t) => !t)} aria-pressed={asTable}>
              {asTable ? 'Show chart' : 'Show as table'}
            </Button>
          }
        >
          {view.runs === 0 ? (
            <p className="text-sm text-fg-faint">No agent runs in this period.</p>
          ) : (
            <StackedColumns columns={view.byDay} series={MODEL_SERIES} format={formatCost} table={asTable} label="Cost by day, stacked by model" />
          )}
        </Card>

        <div className="grid gap-4 md:grid-cols-2">
          <Card title="By project">
            <RankedBars
              format={formatCost}
              items={Object.entries(view.byProject).map(([id, value]) => ({ key: id, label: projectName(id), value }))}
            />
          </Card>
          <Card title="By model">
            <RankedBars
              format={formatCost}
              // Each model in its own series colour, matching the chart above.
              items={Object.entries(view.byModel).map(([m, value]) => ({
                key: m,
                label: modelLabel(m),
                value,
                color: MODEL_SERIES.find((s) => s.id === m)?.color,
              }))}
            />
          </Card>
        </div>

        <div className="grid gap-4 md:grid-cols-[1fr_20rem]">
          <Card title="Most expensive cards">
            {view.cards.length === 0 ? (
              <p className="text-sm text-fg-faint">Nothing yet.</p>
            ) : (
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="text-fg-faint">
                    <th className="border-b border-line py-1.5 pr-3 font-medium">Card</th>
                    <th className="border-b border-line px-3 py-1.5 font-medium">Project</th>
                    <th className="border-b border-line px-3 py-1.5 text-right font-medium">Runs</th>
                    <th className="border-b border-line py-1.5 pl-3 text-right font-medium">Cost</th>
                  </tr>
                </thead>
                <tbody className="tabular-nums">
                  {view.cards.slice(0, 10).map((c) => (
                    <tr key={c.cardId} className="text-fg-secondary">
                      <td className="border-b border-line py-1.5 pr-3">
                        <a href={`#/projects/${c.projectId}?card=${c.cardId}`} className="hover:text-fg hover:underline">
                          <span className="font-mono text-fg-faint">{c.code}</span> {c.title}
                        </a>
                      </td>
                      <td className="border-b border-line px-3 py-1.5 text-fg-muted">{projectName(c.projectId)}</td>
                      <td className="border-b border-line px-3 py-1.5 text-right">{c.runs}</td>
                      <td className="border-b border-line py-1.5 pl-3 text-right text-fg">{formatCost(c.cost)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </Card>
          <Card title="Plan usage">
            <UsageMeters limit={rate.data ?? null} />
          </Card>
        </div>
      </div>
    </Page>
  )
}

function Stat({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <Card aria-label={label}>
      <p className="text-xs text-fg-muted">{label}</p>
      <p className="mt-1 text-4xl font-semibold text-fg md:max-lg:text-3xl">{value}</p>
      {sub && <p className="mt-2 text-[11px] text-fg-faint">{sub}</p>}
    </Card>
  )
}

/** Totals, cost per local day by model, and per project / model / card. */
export function summarise(records: UsageRecord[], since: number, days: number) {
  const byDay: Column[] = Array.from({ length: days }, (_, i) => {
    const d = new Date(since)
    d.setDate(d.getDate() + i)
    return {
      key: dayKey(d),
      label: String(d.getDate()),
      title: d.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' }),
      values: {},
    }
  })
  const index = new Map(byDay.map((c, i) => [c.key, i]))
  const byProject: Record<string, number> = {}
  const byModel: Record<string, number> = {}
  const cards = new Map<string, { cardId: string; projectId: string; code: string; title: string; runs: number; cost: number }>()
  let cost = 0
  let tokensIn = 0
  let tokensOut = 0

  for (const r of records) {
    cost += r.costUsd
    tokensIn += r.inputTokens
    tokensOut += r.outputTokens
    const i = index.get(dayKey(new Date(r.startedAt)))
    if (i !== undefined) {
      const f = family(r.model)
      byDay[i].values[f] = (byDay[i].values[f] ?? 0) + r.costUsd
    }
    byProject[r.projectId] = (byProject[r.projectId] ?? 0) + r.costUsd
    const m = family(r.model)
    byModel[m] = (byModel[m] ?? 0) + r.costUsd
    // Card Maker, Ask and the like have no card.
    if (!r.cardId) continue
    const c = cards.get(r.cardId) ?? { cardId: r.cardId, projectId: r.projectId, code: r.cardCode, title: r.cardTitle, runs: 0, cost: 0 }
    c.runs++
    c.cost += r.costUsd
    cards.set(r.cardId, c)
  }
  return {
    cost,
    runs: records.length,
    tokensIn,
    tokensOut,
    byDay,
    byProject,
    byModel,
    cards: [...cards.values()].sort((a, b) => b.cost - a.cost),
  }
}

const dayKey = (d: Date) => `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`
