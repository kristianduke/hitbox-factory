import { useState } from 'react'
import { Activity, BarChart3, Bell, FolderKanban, Settings } from 'lucide-react'
import { Outlet, useLocation, useMatch, useNavigate } from 'react-router'
import { useProfileEvents } from '../api/profiles'
import { useProject, useProjects } from '../api/queries'
import { useAttentionCards, useBackendEvents } from '../api/runs'
import { GridBackground } from '../components/brand/GridBackground'
import { AppBar, AppBarLink } from '../components/desktop/AppBar'
import { IconButton } from '../components/ui/IconButton'
import { useRouterLink } from './routerLink'
import { UpdateWatcher } from './Updates'

/** The window: app bar (also the titlebar), then the routed page over the grid. */
export function Shell() {
  // Live transcripts, card moves and plan usage from the backend.
  useBackendEvents()
  // Run profiles' output and state.
  useProfileEvents()
  const { pathname } = useLocation()
  const open = useOpenProject()
  const attention = useAttentionCards().data?.length ?? 0
  const section = pathname.startsWith('/agents') ? 'agents' : pathname.startsWith('/usage') ? 'usage' : 'projects'
  // Back into the open project once you're elsewhere; inside it, Projects is the list.
  const projectsLink = useRouterLink(open && !open.current ? open.path : '/')
  const homeLink = useRouterLink('/')
  const agentsLink = useRouterLink('/agents')
  const usageLink = useRouterLink('/usage')
  const inboxLink = useRouterLink('/inbox')
  const navigate = useNavigate()

  return (
    <div className="flex h-dvh flex-col bg-canvas text-fg">
      <AppBar
        home={homeLink}
        trail={open ? [<ProjectCrumb key="p" id={open.id} />] : []}
        nav={
          <>
            <AppBarLink {...projectsLink} icon={FolderKanban} active={section === 'projects'}>
              Projects
            </AppBarLink>
            <AppBarLink {...agentsLink} icon={Activity} active={section === 'agents'}>
              Agents
            </AppBarLink>
            <AppBarLink {...usageLink} icon={BarChart3} active={section === 'usage'}>
              Usage
            </AppBarLink>
          </>
        }
      >
        <a
          {...inboxLink}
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
          onClick={() => navigate('/settings')}
        />
      </AppBar>
      {/* The grid sits outside the scroller: inside it, `inset-0` is one viewport tall and scrolls away. */}
      <div className="relative min-h-0 flex-1">
        <GridBackground />
        <main className="relative h-full overflow-y-auto">
          <div className="h-full">
            <Outlet />
          </div>
        </main>
      </div>
      <UpdateWatcher />
    </div>
  )
}

/**
 * The project last open (its Board, Checkpoints or Settings), kept while you
 * visit another section so the crumb and the Projects link agree. Reaching the
 * list forgets it; so does deleting it. `current` is whether the route is in it.
 */
function useOpenProject() {
  const { pathname } = useLocation()
  const projectMatch = useMatch('/projects/:projectId/*')
  const [last, setLast] = useState<{ id: string; path: string }>()
  const projects = useProjects().data
  // Follow the route during render, not in an effect, so nothing is ever a step behind.
  const next = projectMatch?.params.projectId
    ? { id: projectMatch.params.projectId, path: pathname }
    : pathname === '/'
      ? undefined
      : last
  if (next?.path !== last?.path) setLast(next)
  if (!last) return undefined
  // Gone since (deleted elsewhere, say): the list it is.
  if (projects && !projects.some((p) => p.id === last.id)) return undefined
  return { ...last, current: !!projectMatch }
}

function ProjectCrumb({ id }: { id: string }) {
  const { data } = useProject(id)
  return <>{data?.name ?? '…'}</>
}
