import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { Copy, Minus, Square, X } from 'lucide-react'
import { isDesktop } from '../../lib/desktop'

/**
 * Minimise / maximise / close for an undecorated window, where the app bar is
 * the titlebar. Renders nothing outside Tauri unless `preview` is set (Storybook).
 */
export function WindowControls({ preview = false }: { preview?: boolean }) {
  const [maximized, setMaximized] = useState(false)

  useEffect(() => {
    if (!isDesktop()) return
    let stop: (() => void) | null = null
    let cancelled = false

    void (async () => {
      const { getCurrentWindow } = await import('@tauri-apps/api/window')
      const win = getCurrentWindow()
      setMaximized(await win.isMaximized())
      // Follow the window rather than the button: Win+Up, double-clicking the
      // drag region and edge-snapping all maximise without touching this.
      const unlisten = await win.onResized(() => {
        void win.isMaximized().then((value) => {
          if (!cancelled) setMaximized(value)
        })
      })
      if (cancelled) unlisten()
      else stop = unlisten
    })()

    return () => {
      cancelled = true
      stop?.()
    }
  }, [])

  if (!isDesktop() && !preview) return null

  async function run(action: 'minimize' | 'toggleMaximize' | 'close') {
    if (!isDesktop()) return
    const { getCurrentWindow } = await import('@tauri-apps/api/window')
    const win = getCurrentWindow()
    if (action === 'minimize') await win.minimize()
    else if (action === 'toggleMaximize') await win.toggleMaximize()
    else await win.close()
  }

  return (
    // Negative right margin so the buttons meet the window edge like native ones.
    <div className="-mr-4 ml-1 flex h-15 shrink-0 self-stretch">
      <ControlButton label="Minimise" onClick={() => void run('minimize')}>
        <Minus size={15} strokeWidth={1.75} />
      </ControlButton>
      <ControlButton
        label={maximized ? 'Restore' : 'Maximise'}
        onClick={() => void run('toggleMaximize')}
      >
        {maximized ? (
          <Copy size={13} strokeWidth={1.75} className="-scale-x-100" />
        ) : (
          <Square size={12} strokeWidth={1.75} />
        )}
      </ControlButton>
      <ControlButton label="Close" onClick={() => void run('close')} danger>
        <X size={16} strokeWidth={1.75} />
      </ControlButton>
    </div>
  )
}

function ControlButton({
  label,
  onClick,
  danger = false,
  children,
}: {
  label: string
  onClick: () => void
  danger?: boolean
  children: ReactNode
}) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      onClick={onClick}
      className={`flex w-11 items-center justify-center text-fg-muted transition duration-150 ${
        // red-600 deliberately raw: it's the OS convention for close, not a theme role.
        danger ? 'hover:bg-red-600 hover:text-white' : 'hover:bg-fill-hover hover:text-fg'
      }`}
    >
      {children}
    </button>
  )
}
