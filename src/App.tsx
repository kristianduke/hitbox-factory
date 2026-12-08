import { useState } from 'react'
import { createHashRouter, Navigate, Outlet, RouterProvider, useRouteError } from 'react-router'
import type { RouteObject } from 'react-router'
import { Shell } from './app/Shell'
import { AgentsPage } from './pages/AgentsPage'
import { AskPage } from './pages/AskPage'
import { AskThreadsProvider } from './pages/askThreads'
import { BatchesPage } from './pages/BatchesPage'
import { BoardPage } from './pages/BoardPage'
import { CheckpointsPage } from './pages/CheckpointsPage'
import { DocsPage } from './pages/DocsPage'
import { InboxPage } from './pages/InboxPage'
import { ProjectLayout } from './pages/ProjectLayout'
import { ProjectSettingsPage } from './pages/ProjectSettingsPage'
import { ProjectsPage } from './pages/ProjectsPage'
import { SettingsPage } from './pages/SettingsPage'
import { UsagePage } from './pages/UsagePage'

/**
 * Hash routing: the app is served from a fixed file in the Tauri webview, so
 * there's no server to resolve deep paths; `#/projects/…` always loads.
 *
 * A data router (not `<HashRouter>`) so pages can hold navigation back with
 * `useBlocker`: the settings pages ask before leaving unsaved changes.
 */
export default function App() {
  const [router] = useState(() => createHashRouter(appRoutes))
  return <RouterProvider router={router} />
}

/** The route tree, router-agnostic; Storybook mounts it in a memory router. */
export const appRoutes: RouteObject[] = [
  {
    // A data router catches render errors itself; pass them on to the app's
    // own ErrorBoundary (main.tsx) so a crash still shows the crash screen.
    ErrorBoundary: RethrowError,
    element: (
      <AskThreadsProvider>
        <Outlet />
      </AskThreadsProvider>
    ),
    children: [
      {
        element: <Shell />,
        children: [
          { index: true, element: <ProjectsPage /> },
          {
            path: 'projects/:projectId',
            element: <ProjectLayout />,
            children: [
              { index: true, element: <BoardPage /> },
              { path: 'checkpoints', element: <CheckpointsPage /> },
              { path: 'batches', element: <BatchesPage /> },
              { path: 'docs', element: <DocsPage /> },
              { path: 'ask', element: <AskPage /> },
              { path: 'settings', element: <ProjectSettingsPage /> },
            ],
          },
          { path: 'agents', element: <AgentsPage /> },
          { path: 'inbox', element: <InboxPage /> },
          { path: 'usage', element: <UsagePage /> },
          { path: 'settings', element: <SettingsPage /> },
          { path: '*', element: <Navigate to="/" replace /> },
        ],
      },
    ],
  },
]

function RethrowError(): never {
  throw useRouteError()
}
