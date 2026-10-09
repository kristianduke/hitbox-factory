import { useLayoutEffect, useRef, useState } from 'react'
import { Ban, Check, Circle, ExternalLink, Hand, LoaderCircle, Minus, Play, RotateCcw, Square, X } from 'lucide-react'
import type { OutputLine, ProfileRun, StepStatus } from '../../bindings'
import { cx } from '../../lib/cx'
import { StatusDot } from '../ui/Badge'
import type { BadgeTone } from '../ui/Badge'
import { Button } from '../ui/Button'

/** What a run is doing, in a word or two, and its colour. */
export function runState(run: ProfileRun): { label: string; tone: BadgeTone; live: boolean } {
  switch (run.status) {
    case 'setting_up':
      return { label: 'Setting up', tone: 'accent', live: true }
    case 'running':
      return { label: run.url && !run.ready ? 'Starting' : 'Running', tone: 'accent', live: true }
    case 'awaiting_approval':
      return { label: 'Waiting for approval', tone: 'warn', live: true }
    case 'exited':
      return {
        label: run.exitCode === null ? 'Exited' : `Exited with code ${run.exitCode}`,
        tone: run.exitCode ? 'danger' : 'neutral',
        live: false,
      }
    case 'stopped':
      return { label: 'Stopped', tone: 'neutral', live: false }
    case 'cancelled':
      return { label: 'Cancelled', tone: 'neutral', live: false }
    case 'failed':
      return { label: 'Failed', tone: 'danger', live: false }
  }
}

const streamColour: Record<OutputLine['stream'], string> = {
  stdout: 'text-fg-secondary',
  stderr: 'text-warn',
  system: 'text-fg-faint',
}

type Icon = React.ComponentType<{ size?: number; strokeWidth?: number; className?: string }>

const stepLook: Record<StepStatus, { icon: Icon; colour: string; label: string }> = {
  waiting: { icon: Circle, colour: 'text-fg-dim', label: 'Waiting' },
  running: { icon: LoaderCircle, colour: 'text-accent', label: 'Running' },
  awaiting_approval: { icon: Hand, colour: 'text-warn', label: 'Waiting for approval' },
  done: { icon: Check, colour: 'text-accent', label: 'Done' },
  failed: { icon: X, colour: 'text-danger', label: 'Failed' },
  skipped: { icon: Minus, colour: 'text-fg-dim', label: 'Skipped' },
  stopped: { icon: Square, colour: 'text-fg-muted', label: 'Stopped' },
  cancelled: { icon: Ban, colour: 'text-fg-muted', label: 'Cancelled' },
}

/** Which output to show: setup's, or a step's (an index into the run's steps). */
type Pick = 'setup' | number

/** The step to show unless one's picked: the one under way, else the last one reached. */
function currentPick(run: ProfileRun, hasSetup: boolean): Pick {
  const live = run.steps.findIndex((s) => s.status === 'running' || s.status === 'awaiting_approval')
  if (live >= 0) return live
  if (run.status === 'setting_up') return 'setup'
  const reached = run.steps.map((s) => s.status !== 'waiting' && s.status !== 'skipped').lastIndexOf(true)
  if (reached >= 0) return reached
  return hasSetup ? 'setup' : 0
}

/**
 * A profile run's live output: its state, port and URL on top, the lines
 * underneath, following new ones unless you've scrolled up to read. Stop
 * while it runs; run it again once it's ended.
 *
 * A run of several steps lists them with how far each got, and shows the
 * output of one: the step under way, or the one you pick. An approve step
 * shows the step before it, with Continue and Cancel while it waits.
 */
export function RunOutput({
  run,
  lines,
  onStop,
  stopping = false,
  onOpenUrl,
  onRunAgain,
  onAnswer,
  answering = false,
  className,
}: {
  run: ProfileRun
  lines: OutputLine[]
  onStop?: () => void
  stopping?: boolean
  onOpenUrl?: (url: string) => void
  onRunAgain?: () => void
  /** Continue (`true`) or Cancel a run waiting at an approve step. */
  onAnswer?: (proceed: boolean) => void
  answering?: boolean
  className?: string
}) {
  const state = runState(run)
  const scroller = useRef<HTMLDivElement>(null)
  const stick = useRef(true)
  const [picked, setPicked] = useState<Pick | null>(null)

  const several = run.steps.length > 1
  const hasSetup = lines.some((l) => l.step === null)
  const shown = picked ?? currentPick(run, hasSetup)
  const shownStep = typeof shown === 'number' ? run.steps[shown] : undefined
  // An approve step has no output of its own: it's there to look at the one before.
  const from: number | null | undefined = shown === 'setup' ? null : shownStep?.step.kind === 'approve' ? shown - 1 : shown
  const visible = !several ? lines : from === undefined || (from !== null && from < 0) ? [] : lines.filter((l) => l.step === from)
  const waiting = run.steps.find((s) => s.status === 'awaiting_approval')

  useLayoutEffect(() => {
    const el = scroller.current
    if (el && stick.current) el.scrollTop = el.scrollHeight
  }, [visible.length, shown])

  return (
    <section aria-label={`${run.profileName} output`} className={cx('flex flex-col border border-line bg-canvas/60', className)}>
      <header className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-line px-3 py-2">
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <StatusDot tone={state.tone} />
          <span className="truncate text-sm text-fg">{run.profileName}</span>
          <span className={cx('text-xs', state.tone === 'danger' ? 'text-danger' : state.tone === 'warn' ? 'text-warn' : 'text-fg-muted')}>
            {state.label}
          </span>
          <span className="font-mono text-[11px] text-fg-faint">port {run.port}</span>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {run.url && onOpenUrl && (
            <Button
              size="sm"
              variant="ghost"
              notch="none"
              icon={ExternalLink}
              title={run.url}
              disabled={!state.live}
              onClick={() => onOpenUrl(run.url!)}
            >
              Open
            </Button>
          )}
          {state.live
            ? onStop && (
                <Button size="sm" variant="danger" icon={Square} loading={stopping} onClick={onStop}>
                  Stop
                </Button>
              )
            : onRunAgain && (
                <Button size="sm" icon={RotateCcw} onClick={onRunAgain}>
                  Run again
                </Button>
              )}
        </div>
      </header>
      {run.error && <p className="border-b border-line bg-danger-fill px-3 py-2 text-xs text-danger">{run.error}</p>}
      {waiting && (
        <div
          role="group"
          aria-label="Approval"
          className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-warn-line bg-warn-fill px-3 py-2"
        >
          <p className="min-w-0 flex-1 text-xs text-warn">
            <span className="font-mono">{waiting.step.name}</span>: check the output, then continue.
          </p>
          {onAnswer && (
            <div className="flex shrink-0 gap-2">
              <Button size="sm" variant="ghost" icon={Ban} disabled={answering} onClick={() => onAnswer(false)}>
                Cancel
              </Button>
              <Button size="sm" variant="primary" icon={Play} loading={answering} onClick={() => onAnswer(true)}>
                Continue
              </Button>
            </div>
          )}
        </div>
      )}
      {several && (
        <div role="tablist" aria-label="Steps" className="flex flex-wrap gap-1 border-b border-line px-2 py-1.5">
          {hasSetup && <StepTab label="Setup" selected={shown === 'setup'} onSelect={() => setPicked('setup')} />}
          {run.steps.map((s, i) => (
            <StepTab
              key={i}
              label={s.step.name}
              status={s.status}
              exitCode={s.exitCode}
              selected={shown === i}
              onSelect={() => setPicked(i)}
            />
          ))}
        </div>
      )}
      <div
        ref={scroller}
        role="log"
        aria-label={`${run.profileName} log`}
        tabIndex={0}
        onScroll={(e) => {
          const el = e.currentTarget
          stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40
        }}
        className="h-64 overflow-y-auto px-3 py-2 font-mono text-[11px] leading-relaxed outline-none focus-visible:bg-fill"
      >
        {visible.length === 0 ? (
          <p className="text-fg-faint">
            {shownStep?.status === 'waiting' || shownStep?.status === 'skipped'
              ? `${stepLook[shownStep.status].label}.`
              : state.live
                ? 'Waiting for output…'
                : 'No output.'}
          </p>
        ) : (
          visible.map((l) => (
            <div key={l.seq} className={cx('break-all whitespace-pre-wrap', streamColour[l.stream])}>
              {l.stream === 'system' ? `› ${l.text}` : l.text || ' '}
            </div>
          ))
        )}
      </div>
    </section>
  )
}

function StepTab({
  label,
  status,
  exitCode = null,
  selected,
  onSelect,
}: {
  label: string
  /** None for setup. */
  status?: StepStatus
  exitCode?: number | null
  selected: boolean
  onSelect: () => void
}) {
  const look = status ? stepLook[status] : null
  const Icon = look?.icon
  const detail = look && (status === 'failed' && exitCode !== null ? `Failed, exit code ${exitCode}` : look.label)
  return (
    <button
      type="button"
      role="tab"
      aria-selected={selected}
      aria-label={detail ? `${label}, ${detail}` : label}
      title={detail ?? undefined}
      onClick={onSelect}
      className={cx(
        'flex items-center gap-1.5 border px-2 py-1 font-mono text-[11px] transition',
        selected ? 'border-line-strong bg-fill-hover text-fg' : 'border-transparent text-fg-muted hover:bg-fill hover:text-fg',
      )}
    >
      {Icon && <Icon size={12} strokeWidth={2} className={cx(look.colour, status === 'running' && 'animate-spin')} />}
      {label}
    </button>
  )
}
