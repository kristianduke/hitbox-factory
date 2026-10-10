import { useState } from 'react'
import { Activity, ExternalLink, FileDiff, LayoutGrid, Maximize2, PanelLeft, Send, Square } from 'lucide-react'
import { useNavigate, useSearchParams } from 'react-router'
import { errorMessage } from '../api/client'
import { useProjects } from '../api/queries'
import { useCardDiff, useRateLimit, useRunEvents, useRuns, useSendRunMessage, useStopRun } from '../api/runs'
import type { CardDiff, Run } from '../bindings'
import { AgentGrid } from '../components/agent/AgentGrid'
import { DiffView } from '../components/agent/DiffView'
import { formatAgo, formatCost, formatDuration } from '../components/agent/format'
import { RunStatusBadge } from '../components/agent/RunStatus'
import { Transcript } from '../components/agent/Transcript'
import { UsageMeters } from '../components/agent/UsageMeters'
import { Button } from '../components/ui/Button'
import { ContextMenu, menuPoint } from '../components/ui/ContextMenu'
import type { ContextMenuEntry, ContextMenuPoint } from '../components/ui/ContextMenu'
import { fieldClass } from '../components/ui/Field'
import { IconButton } from '../components/ui/IconButton'
import { Skeleton, Spinner } from '../components/ui/Loading'
import { Overlay } from '../components/ui/Overlay'
import { Segmented } from '../components/ui/Segmented'
import { useToast } from '../components/ui/Toast'
import { modelLabel, effortLabel } from '../domain'
import { cx } from '../lib/cx'

type View = 'list' | 'grid'

const VIEW_KEY = 'hitbox-factory.agents-view'

function loadView(): View {
  try {
    return localStorage.getItem(VIEW_KEY) === 'grid' ? 'grid' : 'list'
  } catch {
    return 'list'
  }
}

function saveView(view: View) {
  try {
    localStorage.setItem(VIEW_KEY, view)
  } catch {
    // a convenience; fine without it
  }
}

/**
 * Every agent run, across projects: what's working now, and what ran before.
 * Pick one to read its transcript: live while it runs, with Stop and a box
 * for sending it a message. The grid view shows every working agent's
 * transcript at once.
 */
export function AgentsPage() {
  const runs = useRuns(null, 200)
  const projects = useProjects()
  const rate = useRateLimit()
  const stop = useStopRun()
  const toast = useToast()
  const [params, setParams] = useSearchParams()
  const navigate = useNavigate()
  // The run whose right click menu is open, where, and what Open is called there.
  const [menu, setMenu] = useState<{ id: string; at: ContextMenuPoint; open: string } | null>(null)

  const list = runs.data ?? []
  const live = list.filter((r) => r.status === 'running')
  const past = list.filter((r) => r.status !== 'running')
  // `?view=` wins; a link to one run opens it in the list; otherwise the last view used.
  const viewParam = params.get('view')
  const view: View = viewParam === 'grid' || viewParam === 'list' ? viewParam : params.has('run') ? 'list' : loadView()
  const selectedId = params.get('run') ?? live[0]?.id ?? past[0]?.id
  const selected = list.find((r) => r.id === selectedId)
  const projectName = (id: string) => projects.data?.find((p) => p.id === id)?.name ?? ''

  const select = (id: string) => setParams({ run: id }, { replace: view === 'list' })
  const switchView = (next: View) => {
    saveView(next)
    setParams({ view: next }, { replace: true })
  }
  // Gone from the list while its menu was open: the menu goes too.
  const menuRun = menu ? list.find((r) => r.id === menu.id) : undefined

  /** A run's right click menu: the same as its buttons. Stop only while it runs. */
  function runMenu(run: Run, open: string): ContextMenuEntry[] {
    return [
      { label: open, icon: Maximize2, onSelect: () => select(run.id) },
      { label: 'Open card', icon: ExternalLink, onSelect: () => navigate(cardPath(run)) },
      'separator',
      ...(run.status === 'running'
        ? [
            {
              label: 'Stop run',
              icon: Square,
              onSelect: () => stop.mutate(run.id, { onError: (e) => toast.error(errorMessage(e)) }),
            },
          ]
        : []),
    ]
  }
  const onMenu = (open: string) => (run: Run, at: ContextMenuPoint) => setMenu({ id: run.id, at, open })

  return (
    <div className="flex h-full min-h-0">
      <aside className="flex w-80 shrink-0 flex-col border-r border-line bg-canvas/80">
        <div className="flex items-start gap-3 border-b border-line px-4 py-4">
          <div className="min-w-0 flex-1">
            <h1 className="heading text-lg text-fg">Agents</h1>
            <p className="mt-0.5 text-xs text-fg-muted">
              {live.length === 0 ? 'Nothing running.' : `${live.length} working now.`}
            </p>
          </div>
          <Segmented
            label="View"
            value={view}
            onChange={switchView}
            options={[
              { value: 'list', label: 'List', icon: PanelLeft },
              { value: 'grid', label: 'Grid', icon: LayoutGrid },
            ]}
          />
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto">
          {runs.isPending ? (
            <div className="flex flex-col gap-2 p-3">
              {[0, 1, 2].map((i) => (
                <Skeleton key={i} className="h-14" />
              ))}
            </div>
          ) : list.length === 0 ? (
            <p className="px-4 py-6 text-sm text-fg-faint">
              No runs yet. Open a card and press <span className="text-fg-secondary">Start now</span>.
            </p>
          ) : (
            <>
              {live.length > 0 && <ListHeading>Working now</ListHeading>}
              {live.map((r) => (
                <RunListItem key={r.id} run={r} project={projectName(r.projectId)} active={view === 'list' && r.id === selectedId} onSelect={select} onMenu={onMenu('Open')} />
              ))}
              {past.length > 0 && <ListHeading>Recent</ListHeading>}
              {past.map((r) => (
                <RunListItem key={r.id} run={r} project={projectName(r.projectId)} active={view === 'list' && r.id === selectedId} onSelect={select} onMenu={onMenu('Open')} />
              ))}
            </>
          )}
        </div>

        <div className="border-t border-line px-4 py-4">
          <p className="mb-3 text-[10px] font-medium uppercase tracking-wider text-fg-faint">Plan usage</p>
          <UsageMeters limit={rate.data ?? null} />
        </div>
      </aside>

      <section className="min-w-0 flex-1">
        {view === 'grid' ? (
          live.length > 0 ? (
            <AgentGrid>
              {live.map((r) => (
                <RunTile key={r.id} run={r} project={projectName(r.projectId)} onOpen={select} onMenu={onMenu('Open in list')} />
              ))}
            </AgentGrid>
          ) : (
            <div className="flex h-full items-center justify-center px-6">
              <div className="flex flex-col items-center border border-line bg-canvas/80 px-10 py-8 text-center backdrop-blur-md">
                <Activity size={26} strokeWidth={1.25} aria-hidden="true" className="text-fg-faint" />
                <p className="mt-3 text-sm text-fg-muted">{runs.isPending ? 'Loading…' : 'Nothing running.'}</p>
              </div>
            </div>
          )
        ) : selected ? (
          <RunDetail key={selected.id} run={selected} project={projectName(selected.projectId)} />
        ) : (
          <div className="flex h-full flex-col items-center justify-center px-6 text-center">
            <Activity size={26} strokeWidth={1.25} aria-hidden="true" className="text-fg-faint" />
            <p className="mt-3 text-sm text-fg-muted">Pick a run to read its transcript.</p>
          </div>
        )}
      </section>

      <ContextMenu
        at={menuRun ? menu!.at : null}
        onClose={() => setMenu(null)}
        items={menuRun ? runMenu(menuRun, menu!.open) : []}
        aria-label="Run actions"
      />
    </div>
  )
}

/** The run's card, open on its board. */
function cardPath(run: Run) {
  return `/projects/${run.projectId}?card=${run.cardId}`
}

function ListHeading({ children }: { children: React.ReactNode }) {
  return <p className="px-4 pt-4 pb-1 text-[10px] font-medium uppercase tracking-wider text-fg-faint">{children}</p>
}

export function RunListItem({
  run,
  project,
  active,
  onSelect,
  onMenu,
}: {
  run: Run
  project: string
  active: boolean
  onSelect: (id: string) => void
  /** Right click (or the menu key): open the run's menu here. */
  onMenu?: (run: Run, at: ContextMenuPoint) => void
}) {
  return (
    <button
      type="button"
      aria-current={active || undefined}
      onClick={() => onSelect(run.id)}
      onContextMenu={
        onMenu
          ? (e) => {
              e.preventDefault()
              onMenu(run, menuPoint(e))
            }
          : undefined
      }
      className={cx(
        'relative flex w-full flex-col gap-1 border-b border-line px-4 py-2.5 text-left transition-colors',
        active ? 'bg-fill-hover' : 'hover:bg-fill',
      )}
    >
      {active && <span aria-hidden="true" className="absolute inset-y-0 left-0 w-0.5 bg-accent" />}
      <span className="flex items-center gap-2">
        <span className="font-mono text-[11px] text-fg-faint">{run.cardCode}</span>
        <span className="min-w-0 flex-1 truncate text-sm text-fg">{run.cardTitle}</span>
      </span>
      <span className="flex items-center gap-2 text-[11px] text-fg-faint">
        <RunStatusBadge status={run.status} />
        <span className="truncate">{project}</span>
        <span className="ml-auto shrink-0">{formatAgo(run.startedAt)}</span>
      </span>
    </button>
  )
}

/**
 * The card's changes (not just this run's), the same view as on the card.
 * Polled while the run is live, so Changes shows up once the agent first
 * writes, not only at run milestones. The run's end refreshes it one last time.
 */
function useRunChanges(run: Run) {
  const [open, setOpen] = useState(false)
  const diff = useCardDiff(run.cardId, run.status === 'running')
  const hasChanges = !!diff.data && diff.data.source !== 'none' && diff.data.files.length > 0
  return { diff: diff.data, hasChanges, open, setOpen }
}

function ChangesOverlay({ run, diff, open, onClose }: { run: Run; diff: CardDiff | undefined; open: boolean; onClose: () => void }) {
  if (!diff) return null
  return (
    <Overlay
      open={open}
      onClose={onClose}
      eyebrow={run.cardCode}
      title={`Changes: ${run.cardTitle}`}
      description={run.status === 'running' ? 'Updating while the agent works.' : 'Everything changed on this card, across all its runs.'}
      size="xl"
    >
      <DiffView diff={diff} className="h-[70vh]" />
    </Overlay>
  )
}

/** One working agent in the grid: who it is, its live transcript, its changes, Stop. */
function RunTile({
  run,
  project,
  onOpen,
  onMenu,
}: {
  run: Run
  project: string
  onOpen: (id: string) => void
  onMenu: (run: Run, at: ContextMenuPoint) => void
}) {
  const events = useRunEvents(run.id)
  const stop = useStopRun()
  const toast = useToast()
  const changes = useRunChanges(run)
  return (
    <article
      aria-label={`${run.cardCode} ${run.cardTitle}`}
      className="flex min-h-0 min-w-0 flex-col border border-line bg-canvas/80 backdrop-blur-md"
      onContextMenu={(e) => {
        e.preventDefault()
        onMenu(run, menuPoint(e))
      }}
    >
      <header className="flex shrink-0 items-center gap-2 border-b border-line py-1.5 pr-1.5 pl-3">
        <div className="min-w-0 flex-1">
          <p className="truncate font-mono text-[11px] text-fg-faint">
            {run.cardCode} · {project} · {modelLabel(run.model)} · {formatAgo(run.startedAt)}
          </p>
          <h2 className="truncate text-sm text-fg">{run.cardTitle}</h2>
        </div>
        {changes.hasChanges && (
          <IconButton variant="bare" size="sm" icon={FileDiff} label="Changes" onClick={() => changes.setOpen(true)} />
        )}
        <IconButton variant="bare" size="sm" icon={Maximize2} label="Open in list" onClick={() => onOpen(run.id)} />
        <IconButton
          variant="bare"
          size="sm"
          icon={Square}
          label="Stop"
          disabled={stop.isPending}
          onClick={() => stop.mutate(run.id, { onError: (e) => toast.error(errorMessage(e)) })}
        />
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto px-3 py-2">
        {events.isPending ? (
          <Spinner label="Loading transcript…" />
        ) : (
          // Capped so one or two agents on a wide screen don't run lines edge to edge.
          <Transcript items={(events.data ?? []).map((e) => e.item)} times={(events.data ?? []).map((e) => e.at)} live className="mx-auto max-w-3xl" />
        )}
      </div>
      <ChangesOverlay run={run} diff={changes.diff} open={changes.open} onClose={() => changes.setOpen(false)} />
    </article>
  )
}

function RunDetail({ run, project }: { run: Run; project: string }) {
  const events = useRunEvents(run.id)
  const stop = useStopRun()
  const send = useSendRunMessage()
  const toast = useToast()
  const navigate = useNavigate()
  const [message, setMessage] = useState('')
  const live = run.status === 'running'
  const changes = useRunChanges(run)

  function submit() {
    const text = message.trim()
    if (!text) return
    send.mutate({ runId: run.id, text }, { onSuccess: () => setMessage(''), onError: (e) => toast.error(errorMessage(e)) })
  }

  return (
    <div className="flex h-full flex-col">
      <header className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-2 border-b border-line bg-canvas/80 px-6 py-3">
        <div className="min-w-0">
          <p className="font-mono text-[11px] text-fg-faint">
            {run.cardCode} · {project}
          </p>
          <h2 className="truncate text-base text-fg">{run.cardTitle}</h2>
        </div>
        <RunStatusBadge status={run.status} />
        <p className="flex flex-wrap gap-x-3 font-mono text-[11px] text-fg-faint">
          <span>{modelLabel(run.model)}</span>
          <span>{effortLabel(run.effort)} effort</span>
          <span className="capitalize">{run.kind === 'initial' ? 'first run' : run.kind}</span>
          {run.usage && <span>{formatCost(run.usage.costUsd)}</span>}
          {run.endedAt && <span>{formatDuration(run.endedAt - run.startedAt)}</span>}
        </p>
        <div className="ml-auto flex items-center gap-2">
          {changes.hasChanges && (
            <Button size="sm" variant="ghost" icon={FileDiff} onClick={() => changes.setOpen(true)}>
              Changes{' '}
              <span className="font-mono text-[11px]">
                <span className="text-accent">+{changes.diff!.additions}</span>{' '}
                <span className="text-danger">−{changes.diff!.deletions}</span>
              </span>
            </Button>
          )}
          <Button
            size="sm"
            variant="ghost"
            icon={ExternalLink}
            onClick={() => navigate(cardPath(run))}
          >
            Open card
          </Button>
          {live && (
            <Button
              size="sm"
              variant="danger"
              icon={Square}
              loading={stop.isPending}
              onClick={() => stop.mutate(run.id, { onError: (e) => toast.error(errorMessage(e)) })}
            >
              Stop
            </Button>
          )}
        </div>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto px-6 py-4">
        {events.isPending ? (
          <Spinner label="Loading transcript…" />
        ) : (
          <Transcript items={(events.data ?? []).map((e) => e.item)} times={(events.data ?? []).map((e) => e.at)} live={live} className="mx-auto max-w-3xl" />
        )}
        {run.error && !live && (
          <p className="mx-auto mt-3 max-w-3xl text-xs text-fg-muted">{run.error}</p>
        )}
      </div>

      <ChangesOverlay run={run} diff={changes.diff} open={changes.open} onClose={() => changes.setOpen(false)} />

      {live && (
        <form
          className="flex shrink-0 items-end gap-2 border-t border-line bg-canvas/80 px-6 py-3"
          onSubmit={(e) => {
            e.preventDefault()
            submit()
          }}
        >
          <textarea
            aria-label="Message the agent"
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault()
                submit()
              }
            }}
            rows={1}
            placeholder="Message the agent. Enter to send."
            className={cx(fieldClass, 'field-sizing-content max-h-40 min-h-10 flex-1 resize-none')}
          />
          <Button type="submit" icon={Send} loading={send.isPending} disabled={!message.trim()}>
            Send
          </Button>
        </form>
      )}
    </div>
  )
}
