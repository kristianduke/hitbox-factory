import { HashRouter, Navigate, Route, Routes } from 'react-router'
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
 */
export default function App() {
  return (
    <HashRouter>
      <AppRoutes />
    </HashRouter>
  )
}

/** The route tree, router-agnostic; Storybook mounts it in a MemoryRouter. */
export function AppRoutes() {
  return (
    <AskThreadsProvider>
      <Routes>
        <Route element={<Shell />}>
          <Route index element={<ProjectsPage />} />
          <Route path="projects/:projectId" element={<ProjectLayout />}>
            <Route index element={<BoardPage />} />
            <Route path="checkpoints" element={<CheckpointsPage />} />
            <Route path="batches" element={<BatchesPage />} />
            <Route path="docs" element={<DocsPage />} />
            <Route path="ask" element={<AskPage />} />
            <Route path="settings" element={<ProjectSettingsPage />} />
          </Route>
          <Route path="agents" element={<AgentsPage />} />
          <Route path="inbox" element={<InboxPage />} />
          <Route path="usage" element={<UsagePage />} />
          <Route path="settings" element={<SettingsPage />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Route>
      </Routes>
    </AskThreadsProvider>
  )
}
