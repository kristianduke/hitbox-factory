import { ArrowLeft, Flag, KanbanSquare, Settings } from 'lucide-react'
import { Outlet, useLocation, useParams } from 'react-router'
import { errorMessage } from '../api/client'
import { useProject } from '../api/queries'
import { useRouterLink } from '../app/routerLink'
import { BarDivider } from '../components/desktop/AppBar'
import { Spinner } from '../components/ui/Loading'
import { cx } from '../lib/cx'
import { PageMessage } from './Page'

/**
 * A project's frame: a sub-header (half a step below the app bar, per the
 * house layout) with its sections, then the section itself.
 */
export function ProjectLayout() {
  const { projectId = '' } = useParams()
  const { pathname } = useLocation()
  const project = useProject(projectId)

  if (project.isPending) return <div className="pt-24"><Spinner label="Loading project…" /></div>
  if (project.isError)
    return (
      <PageMessage title="Project not found">
        {errorMessage(project.error)} <a href="#/" className="text-accent underline">Back to projects</a>
      </PageMessage>
    )

  const base = `/projects/${projectId}`
  const here = pathname.endsWith('/checkpoints') ? 'checkpoints' : pathname.endsWith('/settings') ? 'settings' : 'board'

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
        <Tab to={`${base}/settings`} active={here === 'settings'} icon={Settings}>
          Settings
        </Tab>
      </div>
      <div className="min-h-0 flex-1">
        <Outlet />
      </div>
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
