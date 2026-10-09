import { Component } from 'react'
import type { ErrorInfo, ReactNode } from 'react'
import { FolderKanban, RotateCw, TriangleAlert } from 'lucide-react'
import { GridBackground } from '../components/brand/GridBackground'
import { AppBar } from '../components/desktop/AppBar'
import { Button } from '../components/ui/Button'

/**
 * The last line: a render error anywhere below shows `CrashScreen` instead of
 * unmounting the whole tree, which leaves an empty window.
 */
export class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state: { error: Error | null } = { error: null }

  static getDerivedStateFromError(error: unknown) {
    return { error: error instanceof Error ? error : new Error(String(error)) }
  }

  componentDidCatch(error: unknown, info: ErrorInfo) {
    console.error('Render error', error, info.componentStack)
  }

  render() {
    return this.state.error ? <CrashScreen error={this.state.error} /> : this.props.children
  }
}

/**
 * What a render error leaves on screen. Keeps the app bar, so the window can
 * still be moved and closed. Reload starts the page again; Projects starts
 * from the top, for an error that comes back on the same screen.
 */
export function CrashScreen({
  error,
  onReload = () => window.location.reload(),
  onHome = () => {
    window.location.hash = '#/'
    window.location.reload()
  },
}: {
  error: Error
  onReload?: () => void
  onHome?: () => void
}) {
  return (
    <div className="flex h-dvh flex-col bg-ground text-fg">
      <AppBar />
      <main className="relative min-h-0 flex-1">
        <GridBackground />
        <div className="relative flex h-full items-center justify-center px-6">
          <div
            role="alert"
            className="flex max-w-md flex-col items-center border border-line bg-canvas/80 px-10 py-8 text-center backdrop-blur-md"
          >
            <TriangleAlert size={26} strokeWidth={1.25} aria-hidden="true" className="text-danger" />
            <h1 className="heading mt-3 text-lg text-fg">Something broke</h1>
            <p className="mt-2 font-mono text-xs break-words text-fg-muted">{error.message || 'Unknown error'}</p>
            <div className="mt-6 flex gap-2">
              <Button variant="ghost" icon={FolderKanban} onClick={onHome}>
                Projects
              </Button>
              <Button variant="primary" icon={RotateCw} onClick={onReload}>
                Reload
              </Button>
            </div>
          </div>
        </div>
      </main>
    </div>
  )
}
