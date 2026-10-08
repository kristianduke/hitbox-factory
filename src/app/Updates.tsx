import { useEffect, useState } from 'react'
import { Download } from 'lucide-react'
import { errorMessage } from '../api/client'
import { useAppVersion, useDismissedUpdate, useInstallUpdate, useUpdateCheck } from '../api/updates'
import { useRuns } from '../api/runs'
import { events } from '../bindings'
import type { UpdateInfo, UpdateProgress } from '../bindings'
import { Button } from '../components/ui/Button'
import { Dialog } from '../components/ui/Dialog'
import { Markdown } from '../components/ui/Markdown'

const FIRST_CHECK_MS = 8_000
const EVERY_MS = 6 * 60 * 60_000

/**
 * Looks for a newer version a few seconds after launch and every six hours,
 * and asks before installing it. Builds without an update feed (dev) skip all
 * of this. Settings → Updates checks by hand (the answer shows up here too)
 * and brings back a prompt that was put off.
 */
export function UpdateWatcher() {
  const version = useAppVersion()
  const [armed, setArmed] = useState(false)
  useEffect(() => {
    const t = window.setTimeout(() => setArmed(true), FIRST_CHECK_MS)
    return () => window.clearTimeout(t)
  }, [])
  const enabled = armed && !!version.data?.updates
  const check = useUpdateCheck(enabled, EVERY_MS)
  const [dismissed, setDismissed] = useDismissedUpdate()

  const update = check.data
  if (!update || dismissed === update.version) return null
  return <UpdatePrompt update={update} current={version.data?.version ?? ''} onLater={() => setDismissed(update.version)} />
}

/** "Version X is out": notes, a warning if agents are working, Install & restart. */
export function UpdatePrompt({ update, current, onLater }: { update: UpdateInfo; current: string; onLater: () => void }) {
  const install = useInstallUpdate()
  const running = useRuns(null, 100).data?.filter((r) => r.status === 'running').length ?? 0
  const [progress, setProgress] = useState<UpdateProgress | null>(null)

  useEffect(() => {
    let stop: (() => void) | undefined
    let cancelled = false
    events.updateProgress
      .listen(({ payload }) => setProgress(payload))
      .then((u) => (cancelled ? u() : (stop = u)))
      .catch(() => {})
    return () => {
      cancelled = true
      stop?.()
    }
  }, [])

  const pct = progress?.total ? Math.min(100, Math.round((progress.done / progress.total) * 100)) : null
  return (
    <Dialog
      open
      onClose={install.isPending ? () => {} : onLater}
      title={`Factory ${update.version} is out`}
      description={current ? `You have ${current}.` : undefined}
      footer={
        <>
          <Button variant="ghost" onClick={onLater} disabled={install.isPending}>
            Later
          </Button>
          <Button variant="primary" icon={Download} loading={install.isPending} onClick={() => install.mutate()}>
            Install &amp; restart
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        {update.notes && (
          <div className="max-h-60 overflow-y-auto text-sm">
            <Markdown>{update.notes}</Markdown>
          </div>
        )}
        {running > 0 && (
          <p className="border border-warn-line bg-warn-fill px-3 py-2 text-xs text-warn">
            {running} agent{running === 1 ? ' is' : 's are'} working. Restarting stops {running === 1 ? 'it' : 'them'}; the
            card{running === 1 ? '' : 's'} can be started again afterwards.
          </p>
        )}
        {install.isPending && (
          <div>
            <p className="flex justify-between text-xs text-fg-muted">
              <span>Downloading…</span>
              {pct !== null && <span className="font-mono">{pct}%</span>}
            </p>
            <div role="progressbar" aria-label="Download" aria-valuenow={pct ?? undefined} aria-valuemin={0} aria-valuemax={100} className="mt-1 h-1.5 bg-fill">
              <div className="h-full bg-accent transition-[width]" style={{ width: `${pct ?? 5}%` }} />
            </div>
          </div>
        )}
        {install.isError && <p className="text-xs text-danger">{errorMessage(install.error)}</p>}
      </div>
    </Dialog>
  )
}
