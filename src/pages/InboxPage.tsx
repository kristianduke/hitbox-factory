import { HelpCircle, Inbox, ScanEye } from 'lucide-react'
import { useProjects } from '../api/queries'
import { useAttentionCards } from '../api/runs'
import type { Card } from '../bindings'
import { formatAgo } from '../components/agent/format'
import { Badge } from '../components/ui/Badge'
import { Skeleton } from '../components/ui/Loading'
import { Page, PageHeader } from './Page'

/**
 * Everything waiting on you, across projects: agents with questions, and
 * finished work to test. Oldest waits aren't hidden behind newer ones, the
 * list is newest first, but every card is here until you act on it.
 */
export function InboxPage() {
  const cards = useAttentionCards()
  const projects = useProjects()
  const projectName = (id: string) => projects.data?.find((p) => p.id === id)?.name ?? ''
  const list = cards.data ?? []
  const asking = list.filter((c) => c.status === 'needs_input')
  const toTest = list.filter((c) => c.status === 'review')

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
          {asking.length > 0 && (
            <Group title="Needs an answer" count={asking.length}>
              {asking.map((c) => (
                <Row key={c.id} card={c} project={projectName(c.projectId)} />
              ))}
            </Group>
          )}
          {toTest.length > 0 && (
            <Group title="Ready to test" count={toTest.length}>
              {toTest.map((c) => (
                <Row key={c.id} card={c} project={projectName(c.projectId)} />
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

function Row({ card, project }: { card: Card; project: string }) {
  const asking = card.status === 'needs_input'
  return (
    <li>
      <a
        href={`#/projects/${card.projectId}?card=${card.id}`}
        className="group flex items-center gap-4 border border-line bg-canvas/60 px-4 py-3 transition-colors hover:border-line-strong hover:bg-raised/60"
      >
        {asking ? (
          <HelpCircle size={16} strokeWidth={1.75} className="shrink-0 text-warn" aria-hidden="true" />
        ) : (
          <ScanEye size={16} strokeWidth={1.75} className="shrink-0 text-fg-muted" aria-hidden="true" />
        )}
        <div className="min-w-0 flex-1">
          <p className="flex items-center gap-2">
            <span className="font-mono text-[11px] text-fg-faint">{card.code}</span>
            <span className="truncate text-sm text-fg">{card.title}</span>
          </p>
          <p className="text-xs text-fg-faint">{project}</p>
        </div>
        <Badge tone={asking ? 'warn' : 'neutral'}>{asking ? 'Answer' : 'Test'}</Badge>
        <span className="w-20 shrink-0 text-right text-[11px] text-fg-faint">{formatAgo(card.updatedAt)}</span>
      </a>
    </li>
  )
}
