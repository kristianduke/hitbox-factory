import { useState } from 'react'
import type { ReactNode } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { clearMocks, mockConvertFileSrc, mockIPC, mockWindows } from '@tauri-apps/api/mocks'
import { MemoryRouter } from 'react-router'
import { AppRoutes } from '../App'
import { ToastProvider } from '../components/ui/Toast'
import { MockBackend, seedDemo } from './backend'

/**
 * The whole app, at `path`, over a fresh in-memory backend for stories of
 * real screens. Each mount gets its own backend and query cache, so stories
 * (and their play tests) never leak state into each other.
 */
export function AppStory({
  path,
  seed = seedDemo,
  onBackend,
}: {
  path: string
  seed?: (b: MockBackend) => void
  /** Hands the backend to the story, to push live events, say. */
  onBackend?: (b: MockBackend) => void
}) {
  const [ready] = useState(() => {
    clearMocks()
    const backend = new MockBackend(seed)
    mockIPC(backend.handle, { shouldMockEvents: true })
    // The window controls ask Tauri which window they're in.
    mockWindows('main')
    mockConvertFileSrc('windows')
    onBackend?.(backend)
    return true
  })
  const [client] = useState(
    () => new QueryClient({ defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } } }),
  )
  if (!ready) return null
  return (
    <QueryClientProvider client={client}>
      <ToastProvider>
        <MemoryRouter initialEntries={[path]}>
          <Frame>
            <AppRoutes />
          </Frame>
        </MemoryRouter>
      </ToastProvider>
    </QueryClientProvider>
  )
}

/** A fixed window-sized frame: the app's layout is built around `h-dvh`. */
function Frame({ children }: { children: ReactNode }) {
  return <div className="h-dvh w-full overflow-hidden">{children}</div>
}
