import { CircleAlert, HelpCircle, Inbox, ScanEye } from 'lucide-react'
import { useProjects } from '../api/queries'
import { useAttentionCards } from '../api/runs'
import type { AttentionCard } from '../bindings'
import { formatAgo } from '../components/agent/format'
import { isAsking } from '../components/agent/waiting'
import { Badge } from '../components/ui/Badge'
import { Skeleton } from '../components/ui/Loading'
import { Page, PageHeader } from './Page'

/**
 * Everything waiting on you, across projects: agents with questions or runs
 * that ended early, and finished work to test. Oldest waits aren't hidden behind newer ones, the
 * list is newest first, but every card is here until you act on it.
 */
export function InboxPage() {
  const cards = useAttentionCards()
  const projects = useProjects()
  const projectName = (id: string) => projects.data?.find((p) => p.id === id)?.name ?? ''
  const list = cards.data ?? []
  const waiting = list.filter((a) => a.card.status === 'needs_input')
  const toTest = list.filter((a) => a.card.status === 'review')

  return (
    <Page className="max-w-4xl!">
      <PageHeader title="Inbox" description="Questions to answer and work to test." />
      {cards.isPending ? (
        <div className="flex flex-col gap-2">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-16" />
          ))}
        </div>
      ) : list.length === 0 ? (
        <div className="flex flex-col items-center border border-dashed border-line px-6 py-16 text-center">
          <Inbox size={26} strokeWidth={1.25} aria-hidden="true" className="text-fg-faint" />
          <p className="mt-3 text-sm text-fg-muted">Nothing needs you. Agents will show up here when they do.</p>
        </div>
      ) : (
        <div className="flex flex-col gap-8">
          {waiting.length > 0 && (
            <Group title="Needs input" count={waiting.length}>
              {waiting.map((a) => (
                <Row key={a.card.id} item={a} project={projectName(a.card.projectId)} />
              ))}
            </Group>
          )}
          {toTest.length > 0 && (
            <Group title="Ready to test" count={toTest.length}>
              {toTest.map((a) => (
                <Row key={a.card.id} item={a} project={projectName(a.card.projectId)} />
              ))}
            </Group>
          )}
        </div>
      )}
    </Page>
  )
}

function Group({ title, count, children }: { title: string; count: number; children: React.ReactNode }) {
  return (
    <section aria-label={title}>
      <h2 className="mb-2 flex items-center gap-2 text-xs font-medium uppercase tracking-wider text-fg-muted">
        {title} <span className="font-mono text-fg-faint">{count}</span>
      </h2>
      <ul className="flex flex-col gap-2">{children}</ul>
    </section>
  )
}

function Row({ item: { card, waiting }, project }: { item: AttentionCard; project: string }) {
  const needsInput = card.status === 'needs_input'
  const asking = needsInput && isAsking(waiting)
  const stopped = needsInput && !asking
  // What it waits on, in a line: the agent's first question, or why its run ended.
  const questions = waiting?.report?.questions ?? []
  const detail = asking
    ? (questions[0]?.question ?? waiting?.report?.summary ?? '')
    : stopped
      ? (waiting?.body ?? 'The run ended without finishing.')
      : ''
  const more = questions.length > 1 ? ` (+${questions.length - 1} more)` : ''
  return (
    <li>
      <a
        href={`#/projects/${card.projectId}?card=${card.id}`}
        className="group flex items-center gap-4 border border-line bg-canvas/60 px-4 py-3 transition-colors hover:border-line-strong hover:bg-raised/60"
      >
        {asking ? (
          <HelpCircle size={16} strokeWidth={1.75} className="shrink-0 text-warn" aria-hidden="true" />
        ) : stopped ? (
          <CircleAlert size={16} strokeWidth={1.75} className="shrink-0 text-warn" aria-hidden="true" />
        ) : (
          <ScanEye size={16} strokeWidth={1.75} className="shrink-0 text-fg-muted" aria-hidden="true" />
        )}
        <div className="min-w-0 flex-1">
          <p className="flex items-center gap-2">
            <span className="font-mono text-[11px] text-fg-faint">{card.code}</span>
            <span className="truncate text-sm text-fg">{card.title}</span>
          </p>
          {detail && <p className="truncate text-xs text-fg-secondary">{firstLine(detail) + (asking ? more : '')}</p>}
          <p className="text-xs text-fg-faint">{project}</p>
        </div>
        <Badge tone={needsInput ? 'warn' : 'neutral'}>{asking ? 'Answer' : stopped ? 'Stopped' : 'Test'}</Badge>
        <span className="w-20 shrink-0 text-right text-[11px] text-fg-faint">{formatAgo(card.updatedAt)}</span>
      </a>
    </li>
  )
}

/** The first line of some markdown, for a one-line preview. */
function firstLine(text: string) {
  return text.trim().split('\n')[0].replace(/[`*_]/g, '')
}
