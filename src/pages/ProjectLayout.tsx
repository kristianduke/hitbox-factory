import { useState } from 'react'
import { ArrowLeft, BookOpen, Flag, KanbanSquare, MessageCircleQuestion, Package, Settings, X } from 'lucide-react'
import { Outlet, useLocation, useParams } from 'react-router'
import { errorMessage } from '../api/client'
import {
  useActiveRunProfile,
  useProjectProfileRuns,
  useRunProfiles,
  useStartProjectProfileRun,
  useStopProfileRun,
} from '../api/profiles'
import { useProject } from '../api/queries'
import { useRouterLink } from '../app/routerLink'
import { BarDivider } from '../components/desktop/AppBar'
import { RunControl } from '../components/run/RunControl'
import { IconButton } from '../components/ui/IconButton'
import { Spinner } from '../components/ui/Loading'
import { SectionLabel } from '../components/ui/SectionLabel'
import { useToast } from '../components/ui/Toast'
import { BATCH } from '../domain'
import { cx } from '../lib/cx'
import { PageMessage } from './Page'
import { ProfileRunPanel } from './ProfileRunPanel'

/**
 * A project's frame: a sub-header (half a step below the app bar, per the
 * house layout) with its sections and the run control, then the section
 * itself, with the output of runs in the project's own folder docked below.
 */
export function ProjectLayout() {
  const { projectId = '' } = useParams()
  const { pathname } = useLocation()
  const project = useProject(projectId)
  const profiles = useRunProfiles(projectId)
  const runs = useProjectProfileRuns(projectId)
  const [active, pick] = useActiveRunProfile(projectId, profiles.data)
  const start = useStartProjectProfileRun(projectId)
  const stop = useStopProfileRun()
  const toast = useToast()
  // The output panel, open for one project at a time: leaving closes it.
  const [outputFor, setOutputFor] = useState<string | null>(null)

  if (project.isPending) return <div className="pt-24"><Spinner label="Loading project…" /></div>
  if (project.isError)
    return (
      <PageMessage title="Project not found">
        {errorMessage(project.error)} <a href="#/" className="text-accent underline">Back to projects</a>
      </PageMessage>
    )

  const base = `/projects/${projectId}`
  const here = ['checkpoints', 'batches', 'docs', 'ask', 'settings'].find((s) => pathname.endsWith(`/${s}`)) ?? 'board'

  const runList = runs.data ?? []
  const live = runList.filter((r) => r.endedAt === null)
  const outputOpen = outputFor === projectId && runList.length > 0
  function run(profileId: string) {
    start.mutate(
      { profileId },
      {
        onSuccess: () => setOutputFor(projectId),
        onError: (e) => toast.error(`Couldn’t run: ${errorMessage(e)}`),
      },
    )
  }

  return (
    <div className="flex h-full flex-col">
      <div className="sticky top-0 z-45 flex h-12 shrink-0 items-center gap-1 border-b border-line bg-canvas/90 px-4 backdrop-blur-md">
        <Tab to="/" active={false} icon={ArrowLeft} label="Back to projects">
          Back
        </Tab>
        <span className="mx-2 flex">
          <BarDivider />
        </span>
        <Tab to={base} active={here === 'board'} icon={KanbanSquare}>
          Board
        </Tab>
        <Tab to={`${base}/checkpoints`} active={here === 'checkpoints'} icon={Flag}>
          Checkpoints
        </Tab>
        <Tab to={`${base}/batches`} active={here === 'batches'} icon={Package}>
          {BATCH.Many}
        </Tab>
        <Tab to={`${base}/docs`} active={here === 'docs'} icon={BookOpen}>
          Docs
        </Tab>
        <Tab to={`${base}/ask`} active={here === 'ask'} icon={MessageCircleQuestion}>
          Ask
        </Tab>
        <Tab to={`${base}/settings`} active={here === 'settings'} icon={Settings}>
          Settings
        </Tab>
        <div className="ml-auto">
          <RunControl
            profiles={profiles.data ?? []}
            activeId={active?.id}
            onPick={pick}
            running={live.map((r) => r.profileId)}
            waiting={live.filter((r) => r.status === 'awaiting_approval').map((r) => r.profileId)}
            onReview={() => setOutputFor(projectId)}
            starting={start.isPending}
            stopping={stop.isPending}
            onRun={() => active && run(active.id)}
            onStop={() => {
              const r = live.find((x) => x.profileId === active?.id)
              if (r) stop.mutate(r.id, { onError: (e) => toast.error(`Couldn’t stop: ${errorMessage(e)}`) })
            }}
            onShowOutput={runList.length > 0 && !outputOpen ? () => setOutputFor(projectId) : undefined}
          />
        </div>
      </div>
      <div className="min-h-0 flex-1">
        <Outlet />
      </div>
      {outputOpen && (
        <section aria-label="Run output" className="flex max-h-[45%] shrink-0 flex-col border-t border-line bg-canvas">
          <div className="flex h-10 shrink-0 items-center justify-between pr-2 pl-4">
            <SectionLabel>Run</SectionLabel>
            <IconButton label="Close output" icon={X} variant="bare" size="sm" onClick={() => setOutputFor(null)} />
          </div>
          <div className="flex min-h-0 flex-col gap-3 overflow-y-auto px-4 pb-4">
            {runList.map((r) => (
              <ProfileRunPanel key={r.id} run={r} onRunAgain={() => run(r.profileId)} />
            ))}
          </div>
        </section>
      )}
    </div>
  )
}

function Tab({
  to,
  active,
  icon: Icon,
  label,
  children,
}: {
  to: string
  active: boolean
  icon: React.ComponentType<{ size?: number; strokeWidth?: number }>
  /** An accessible name when the text alone is too terse. */
  label?: string
  children: React.ReactNode
}) {
  return (
    <a
      {...useRouterLink(to)}
      aria-label={label}
      title={label}
      aria-current={active ? 'page' : undefined}
      className={cx(
        'flex h-8 items-center gap-1.5 px-3 text-sm transition-colors duration-200',
        active ? 'bg-fill-hover text-fg' : 'text-fg-muted hover:bg-fill hover:text-fg',
      )}
    >
      <Icon size={14} strokeWidth={1.75} aria-hidden="true" />
      {children}
    </a>
  )
}
