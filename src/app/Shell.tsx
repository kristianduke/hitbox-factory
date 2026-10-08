import { Activity, BarChart3, Bell, FolderKanban, Settings } from 'lucide-react'
import { Outlet, useLocation, useMatch } from 'react-router'
import { useProfileEvents } from '../api/profiles'
import { useProject } from '../api/queries'
import { useAttentionCards, useBackendEvents } from '../api/runs'
import { GridBackground } from '../components/brand/GridBackground'
import { AppBar, AppBarLink } from '../components/desktop/AppBar'
import { IconButton } from '../components/ui/IconButton'
import { UpdateWatcher } from './Updates'

/** The window: app bar (also the titlebar), then the routed page over the grid. */
export function Shell() {
  // Live transcripts, card moves and plan usage from the backend.
  useBackendEvents()
  // Run profiles' output and state.
  useProfileEvents()
  const { pathname } = useLocation()
  const projectMatch = useMatch('/projects/:projectId/*')
  const attention = useAttentionCards().data?.length ?? 0
  const section = pathname.startsWith('/agents') ? 'agents' : pathname.startsWith('/usage') ? 'usage' : 'projects'

  return (
    <div className="flex h-dvh flex-col bg-canvas text-fg">
      <AppBar
        trail={projectMatch?.params.projectId ? [<ProjectCrumb key="p" id={projectMatch.params.projectId} />] : []}
        nav={
          <>
            <AppBarLink href="#/" icon={FolderKanban} active={section === 'projects'}>
              Projects
            </AppBarLink>
            <AppBarLink href="#/agents" icon={Activity} active={section === 'agents'}>
              Agents
            </AppBarLink>
            <AppBarLink href="#/usage" icon={BarChart3} active={section === 'usage'}>
              Usage
            </AppBarLink>
          </>
        }
      >
        <a
          href="#/inbox"
          aria-label={attention ? `Inbox: ${attention} card${attention === 1 ? '' : 's'} need you` : 'Inbox'}
          title="Cards that need you"
          aria-current={pathname.startsWith('/inbox') ? 'page' : undefined}
          className="relative flex h-8 w-8 items-center justify-center text-fg-muted transition hover:bg-fill-hover hover:text-fg aria-[current=page]:text-fg"
        >
          <Bell size={14} strokeWidth={1.75} aria-hidden="true" />
          {attention > 0 && (
            <span className="absolute -top-0.5 -right-0.5 flex h-4 min-w-4 items-center justify-center bg-warn px-1 font-mono text-[10px] leading-none font-semibold text-canvas">
              {attention}
            </span>
          )}
        </a>
        <IconButton
          label="Settings"
          icon={Settings}
          variant="bare"
          size="sm"
          active={pathname.startsWith('/settings')}
          onClick={() => (window.location.hash = '#/settings')}
        />
      </AppBar>
      <main className="relative min-h-0 flex-1 overflow-y-auto">
        <GridBackground />
        <div className="relative h-full">
          <Outlet />
        </div>
      </main>
      <UpdateWatcher />
    </div>
  )
}

function ProjectCrumb({ id }: { id: string }) {
  const { data } = useProject(id)
  return <>{data?.name ?? '…'}</>
}
