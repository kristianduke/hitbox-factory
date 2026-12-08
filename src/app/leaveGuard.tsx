import { useCallback, useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { useBlocker, useLocation, useNavigate } from 'react-router'
import type { Location } from 'react-router'
import { commands } from '../bindings'
import { Button } from '../components/ui/Button'
import { Dialog } from '../components/ui/Dialog'
import { isDesktop } from '../lib/desktop'

/** Where the user was headed when the guard stopped them. */
type Leaving = { kind: 'route'; to: Location } | { kind: 'window' }

/**
 * Asks before unsaved changes are left behind: Save (then go), Discard (go
 * anyway) or Stay. Covers every in-app navigation to another path (app bar,
 * project bar, links, `navigate()`); a change of search params alone (a tab
 * within the page) goes through. Also covers closing the window when that
 * would quit (with close to tray on the window only hides, so nothing is
 * lost), and a reload, through the webview's own `beforeunload` prompt.
 *
 * `save` resolves once saved and rejects if it failed, having reported the
 * failure itself; a failed save stays on the page.
 *
 * Built on React Router's `useBlocker`, so the app runs on a data router.
 * A router holds one blocker at a time: one guard per screen.
 */
export function useLeaveGuard({
  dirty,
  save,
  what,
}: {
  dirty: boolean
  save: () => Promise<unknown>
  /** What has unsaved changes, for the dialog: "project settings". */
  what: string
}): { dialog: ReactNode; release: () => void } {
  const navigate = useNavigate()
  const { pathname } = useLocation()
  // Lets navigation through without asking: after a save from the dialog,
  // or once the thing being edited is gone (deleted).
  const released = useRef(false)
  useEffect(() => {
    released.current = false
  }, [pathname])

  const blocker = useBlocker(
    useCallback(
      ({ currentLocation, nextLocation }: { currentLocation: Location; nextLocation: Location }) =>
        dirty && !released.current && currentLocation.pathname !== nextLocation.pathname,
      [dirty],
    ),
  )
  const [closing, setClosing] = useState(false)
  // Where Save from the dialog goes once it's saved; the dialog stays up meanwhile.
  const [saving, setSaving] = useState<Leaving | null>(null)

  // Closing the window. A JS close listener makes Tauri hold every close for
  // it, so it's only there while there is something to lose.
  useEffect(() => {
    if (!dirty || !isDesktop()) return
    let cancelled = false
    let stop: (() => void) | undefined
    void (async () => {
      const { getCurrentWindow } = await import('@tauri-apps/api/window')
      const unlisten = await getCurrentWindow().onCloseRequested(async (e) => {
        // Never let the listener destroy the window itself: with close to
        // tray on, the backend has just hidden it, and the edits are kept.
        e.preventDefault()
        if (released.current) return
        const settings = await commands.getSettings()
        if (settings.status === 'ok' && settings.data.closeToTray) return
        setClosing(true)
      })
      if (cancelled) unlisten()
      else stop = unlisten
    })().catch(() => {})
    return () => {
      cancelled = true
      stop?.()
    }
  }, [dirty])

  // A reload (or anything else that unloads the page).
  useEffect(() => {
    if (!dirty) return
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (!released.current) e.preventDefault()
    }
    window.addEventListener('beforeunload', onBeforeUnload)
    return () => window.removeEventListener('beforeunload', onBeforeUnload)
  }, [dirty])

  const asking: Leaving | null =
    saving ?? (blocker.state === 'blocked' ? { kind: 'route', to: blocker.location } : closing ? { kind: 'window' } : null)

  function stay() {
    if (blocker.state === 'blocked') blocker.reset()
    setClosing(false)
  }

  function go(leaving: Leaving) {
    released.current = true
    if (leaving.kind === 'route') navigate(leaving.to)
    else void closeWindow()
  }

  function discard() {
    if (!asking) return
    if (blocker.state === 'blocked') blocker.proceed()
    else go(asking)
    setClosing(false)
  }

  async function saveThenGo() {
    if (!asking) return
    const leaving = asking
    setSaving(leaving)
    // The blocker belongs to this form, which a save may remount; let the
    // navigation start again from scratch once it's saved.
    stay()
    try {
      await save()
      go(leaving)
    } catch {
      // The save said what went wrong; stay to fix it.
    } finally {
      setSaving(null)
    }
  }

  const dialog = (
    <Dialog
      open={asking !== null}
      onClose={() => {
        if (!saving) stay()
      }}
      title="Unsaved changes"
      description={`Your changes to ${what} haven't been saved.`}
      footer={
        <>
          <Button variant="ghost" disabled={!!saving} onClick={stay}>
            Stay
          </Button>
          <Button variant="danger" disabled={!!saving} onClick={discard}>
            Discard
          </Button>
          <Button variant="primary" loading={!!saving} onClick={() => void saveThenGo()}>
            Save
          </Button>
        </>
      }
    />
  )

  return {
    dialog,
    release: () => {
      released.current = true
    },
  }
}

/** Closes the window for good: the user chose to, past the guard. */
async function closeWindow() {
  const { getCurrentWindow } = await import('@tauri-apps/api/window')
  await getCurrentWindow().destroy()
}
