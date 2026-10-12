import type { Run, RunKind, ThreadEntry, ThreadKind } from '../bindings'
import { effortLabel, modelLabel } from '../domain'
import { Markdown } from '../components/ui/Markdown'
import { AgentReport } from '../components/agent/AgentReport'
import { formatAgo, formatCost, formatDuration } from '../components/agent/format'
import { RunStatusBadge } from '../components/agent/RunStatus'

const kindLabel: Record<RunKind, string> = {
  initial: 'First run',
  answer: 'Answer',
  fix: 'Fix',
  rebase: 'Rebase',
}

// The thread entry that starts each kind of follow-up.
const askedBy: Record<Exclude<RunKind, 'initial'>, ThreadKind> = {
  answer: 'answer',
  fix: 'review',
  rebase: 'system',
}

const askedLabel: Record<RunKind, string> = {
  initial: 'Card prompt',
  answer: 'Your answer',
  fix: 'Changes asked for',
  rebase: 'Why',
}

/**
 * What started a run: the card prompt for a first run, or the answer, review
 * or merge conflict that resumed it. Answers and reviews are written just
 * before their run starts, so it's the latest of its kind since the run before.
 */
export function runAsked(run: Run, runs: Run[], thread: ThreadEntry[], prompt: string): string | null {
  if (run.kind === 'initial') return prompt.trim() || null
  const kind = askedBy[run.kind]
  const own = thread.find((e) => e.runId === run.id && e.kind === kind)
  if (own) return own.body
  const since = Math.max(0, ...runs.filter((r) => r.startedAt < run.startedAt).map((r) => r.startedAt))
  const entry = thread
    .filter((e) => e.kind === kind && e.createdAt >= since && e.createdAt <= run.startedAt)
    .sort((a, b) => b.createdAt - a.createdAt)[0]
  return entry?.body ?? null
}

/**
 * A card's agent runs, newest first: how each went, what it was asked, and
 * what the agent reported back.
 */
export function RunHistory({
  runs,
  thread,
  prompt,
  now,
}: {
  runs: Run[]
  thread: ThreadEntry[]
  /** The card's prompt, what a first run is asked. */
  prompt: string
  /** For stable "x min ago" in stories. */
  now?: number
}) {
  const newest = [...runs].sort((a, b) => b.startedAt - a.startedAt)
  if (newest.length === 0) return <p className="text-xs text-fg-faint">No runs yet.</p>
  return (
    <ol aria-label="Runs" className="flex flex-col">
      {newest.map((r) => {
        const asked = runAsked(r, runs, thread, prompt)
        const took = r.usage?.durationMs ?? (r.endedAt !== null ? r.endedAt - r.startedAt : null)
        return (
          <li
            key={r.id}
            aria-label={`${kindLabel[r.kind]}, ${formatAgo(r.startedAt, now)}`}
            className="flex flex-col gap-3 border-b border-line py-4 first:pt-0 last:border-b-0 last:pb-0"
          >
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
              <RunStatusBadge status={r.status} />
              <span className="text-fg-secondary">{kindLabel[r.kind]}</span>
              <span className="font-mono text-fg-faint">
                {modelLabel(r.model)} · {effortLabel(r.effort)}
              </span>
              <span className="text-fg-faint">{formatAgo(r.startedAt, now)}</span>
              {took !== null && <span className="font-mono text-fg-faint">{formatDuration(took)}</span>}
              {r.usage && <span className="font-mono text-fg-faint">{formatCost(r.usage.costUsd)}</span>}
              <a
                href={`#/agents?run=${r.id}`}
                className="ml-auto text-fg-muted underline-offset-2 hover:text-fg hover:underline"
              >
                Transcript
              </a>
            </div>
            {asked && (
              <section className="border border-line bg-raised/40 px-3 py-2">
                <h4 className="mb-1 text-[10px] font-medium uppercase tracking-wider text-fg-faint">
                  {askedLabel[r.kind]}
                </h4>
                <Markdown className="text-xs">{asked}</Markdown>
              </section>
            )}
            {r.error && r.status !== 'complete' && <p className="text-xs text-danger">{r.error}</p>}
            {r.report && <AgentReport report={r.report} />}
            {!r.report && !r.error && r.status === 'running' && (
              <p className="text-xs text-fg-faint">Working. The report shows here when it's done.</p>
            )}
          </li>
        )
      })}
    </ol>
  )
}
