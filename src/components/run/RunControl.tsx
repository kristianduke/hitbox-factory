import { Hand, Play, Square, SquareTerminal } from 'lucide-react'
import { profileSummary } from '../../api/profiles'
import type { RunProfile } from '../../bindings'
import { StatusDot } from '../ui/Badge'
import { Button } from '../ui/Button'
import { IconButton } from '../ui/IconButton'
import { Select } from '../ui/Select'

/**
 * The project bar's run control, JetBrains style: pick the active profile,
 * then Play runs it. While it runs, Play becomes Stop. A run paused at an
 * approve step says so, and opens its output. Nothing at all when the
 * project has no profiles.
 */
export function RunControl({
  profiles,
  activeId,
  onPick,
  running = [],
  waiting = [],
  onReview,
  starting = false,
  stopping = false,
  onRun,
  onStop,
  onShowOutput,
}: {
  profiles: RunProfile[]
  activeId?: string
  onPick: (profileId: string) => void
  /** Profiles running in this folder now. */
  running?: string[]
  /** Of those, the ones paused at an approve step. */
  waiting?: string[]
  /** Bring up the output of a run that's waiting, to continue or cancel it. */
  onReview?: () => void
  starting?: boolean
  stopping?: boolean
  onRun: () => void
  onStop: () => void
  /** There's output to look at: a button to bring it back. */
  onShowOutput?: () => void
}) {
  if (profiles.length === 0) return null
  const active = profiles.find((p) => p.id === activeId) ?? profiles[0]
  const live = running.includes(active.id)
  const paused = waiting.includes(active.id)

  return (
    <div className="flex items-center gap-1">
      {paused && (
        <Button
          variant="ghost"
          size="sm"
          notch="none"
          icon={Hand}
          title={`${active.name} is waiting for approval`}
          className="h-8 text-warn"
          onClick={onReview}
        >
          Waiting
        </Button>
      )}
      {onShowOutput && <IconButton label="Show output" icon={SquareTerminal} variant="bare" size="sm" onClick={onShowOutput} />}
      <div className="w-48">
        <Select
          aria-label="Run profile"
          value={active.id}
          onChange={onPick}
          className="h-8"
          options={profiles.map((p) => ({
            value: p.id,
            label: p.name,
            description: waiting.includes(p.id) ? 'Waiting for approval' : running.includes(p.id) ? 'Running' : profileSummary(p),
            leading: running.includes(p.id) ? <StatusDot tone={waiting.includes(p.id) ? 'warn' : 'accent'} /> : undefined,
          }))}
        />
      </div>
      {live ? (
        <Button
          variant="danger"
          size="sm"
          icon={Square}
          loading={stopping}
          aria-label={`Stop ${active.name}`}
          title={`Stop ${active.name}`}
          className="h-8"
          onClick={onStop}
        />
      ) : (
        <Button
          variant="accent"
          size="sm"
          icon={Play}
          loading={starting}
          aria-label={`Run ${active.name}`}
          title={`Run ${active.name}`}
          className="h-8"
          onClick={onRun}
        />
      )}
    </div>
  )
}
