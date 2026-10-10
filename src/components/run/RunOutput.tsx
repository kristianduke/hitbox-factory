import { useLayoutEffect, useRef, useState } from 'react'
import { Ban, Check, Circle, ExternalLink, Hand, ListChecks, LoaderCircle, Minus, Play, RotateCcw, Square, X } from 'lucide-react'
import type { OutputLine, ProfileRun, StepRun, StepStatus } from '../../bindings'
import { cx } from '../../lib/cx'
import { formatCost } from '../agent/format'
import { StatusDot } from '../ui/Badge'
import type { BadgeTone } from '../ui/Badge'
import { Button } from '../ui/Button'
import { fieldClass } from '../ui/Field'

/** What a run is doing, in a word or two, and its colour. */
export function runState(run: ProfileRun): { label: string; tone: BadgeTone; live: boolean } {
  switch (run.status) {
    case 'setting_up':
      return { label: 'Setting up', tone: 'accent', live: true }
    case 'running':
      return { label: run.url && !run.ready ? 'Starting' : 'Running', tone: 'accent', live: true }
    case 'awaiting_approval': {
      const choosing = run.steps.some((s) => s.status === 'awaiting_approval' && s.step.kind === 'choice')
      return { label: choosing ? 'Waiting for a choice' : 'Waiting for approval', tone: 'warn', live: true }
    }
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
 * shows the step before it, with Continue and Cancel while it waits, and
 * that step's result to edit before going on. A choice step waits with a
 * button per option, and Cancel. A Claude step's output is its answer, and
 * its tab carries the cost.
 */
export function RunOutput({
  run,
  lines,
  onStop,
  stopping = false,
  onOpenUrl,
  onRunAgain,
  onAnswer,
  onChoose,
  answering = false,
  className,
}: {
  run: ProfileRun
  lines: OutputLine[]
  onStop?: () => void
  stopping?: boolean
  onOpenUrl?: (url: string) => void
  onRunAgain?: () => void
  /**
   * Continue (`true`) or Cancel a run waiting at an approve step. `edited`:
   * the previous step's result, if it was changed.
   */
  onAnswer?: (proceed: boolean, edited?: string) => void
  /** Pick one of the options of a run waiting at a choice step. Cancel is `onAnswer(false)`. */
  onChoose?: (option: string) => void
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
  const waitingAt = run.steps.findIndex((s) => s.status === 'awaiting_approval')
  const waiting = waitingAt >= 0 ? run.steps[waitingAt] : undefined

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
      {waiting?.step.kind === 'choice' ? (
        <Choice
          key={`${run.id}:${waitingAt}`}
          name={waiting.step.name}
          options={waiting.step.options}
          onChoose={onChoose}
          onCancel={onAnswer && (() => onAnswer(false))}
          answering={answering}
        />
      ) : waiting && (
        <Approval
          // A fresh edit for each pause.
          key={`${run.id}:${waitingAt}`}
          step={waiting}
          before={run.steps[waitingAt - 1]}
          onAnswer={onAnswer}
          answering={answering}
        />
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
              cost={s.costUsd}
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

/**
 * The bar over a run paused at a choice step: a button per option, and
 * Cancel. The one clicked shows as busy until the run moves on.
 */
function Choice({
  name,
  options,
  onChoose,
  onCancel,
  answering,
}: {
  name: string
  options: string[]
  onChoose?: (option: string) => void
  onCancel?: () => void
  answering: boolean
}) {
  const [picked, setPicked] = useState<string | null>(null)
  return (
    <div role="group" aria-label="Choice" className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-warn-line bg-warn-fill px-3 py-2">
      <p className="flex min-w-0 flex-1 items-center gap-1.5 text-xs text-warn">
        <ListChecks size={14} strokeWidth={2} className="shrink-0" />
        <span>
          <span className="font-mono">{name}</span>: pick one.
        </span>
      </p>
      <div className="flex shrink-0 flex-wrap gap-2">
        {onCancel && (
          <Button size="sm" variant="ghost" icon={Ban} disabled={answering} onClick={onCancel}>
            Cancel
          </Button>
        )}
        {onChoose &&
          options.map((o) => (
            <Button
              key={o}
              size="sm"
              variant="primary"
              loading={answering && picked === o}
              disabled={answering && picked !== o}
              onClick={() => {
                setPicked(o)
                onChoose(o)
              }}
            >
              {o}
            </Button>
          ))}
      </div>
    </div>
  )
}

/**
 * The bar over a run paused at an approve step: Continue and Cancel, and the
 * result of the step before (when it has one) to edit first. Continue sends
 * the edit only if there is one.
 */
function Approval({
  step,
  before,
  onAnswer,
  answering,
}: {
  step: StepRun
  before?: StepRun
  onAnswer?: (proceed: boolean, edited?: string) => void
  answering: boolean
}) {
  const result = before?.result ?? null
  const [text, setText] = useState(result ?? '')
  const edited = result !== null && text !== result
  return (
    <div role="group" aria-label="Approval" className="flex flex-col gap-2 border-b border-warn-line bg-warn-fill px-3 py-2">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <p className="min-w-0 flex-1 text-xs text-warn">
          <span className="font-mono">{step.step.name}</span>:{' '}
          {result === null ? 'check the output, then continue.' : 'check the result, edit it if needed, then continue.'}
        </p>
        {onAnswer && (
          <div className="flex shrink-0 gap-2">
            <Button size="sm" variant="ghost" icon={Ban} disabled={answering} onClick={() => onAnswer(false)}>
              Cancel
            </Button>
            <Button
              size="sm"
              variant="primary"
              icon={Play}
              loading={answering}
              onClick={() => (edited ? onAnswer(true, text) : onAnswer(true))}
            >
              Continue
            </Button>
          </div>
        )}
      </div>
      {result !== null && before && (
        <textarea
          aria-label={`Result of ${before.step.name}`}
          value={text}
          onChange={(e) => setText(e.target.value)}
          readOnly={!onAnswer}
          rows={6}
          spellCheck={false}
          className={cx(fieldClass, 'field-sizing-content max-h-72 min-h-24 resize-y bg-canvas/80 font-mono text-xs leading-relaxed')}
        />
      )}
      {edited && <p className="text-[11px] text-fg-muted">Edited. The steps after get this text.</p>}
    </div>
  )
}

function StepTab({
  label,
  status,
  exitCode = null,
  cost = null,
  selected,
  onSelect,
}: {
  label: string
  /** None for setup. */
  status?: StepStatus
  exitCode?: number | null
  /** A Claude step's. */
  cost?: number | null
  selected: boolean
  onSelect: () => void
}) {
  const look = status ? stepLook[status] : null
  const Icon = look?.icon
  const state = look && (status === 'failed' && exitCode !== null ? `Failed, exit code ${exitCode}` : look.label)
  const detail = state && cost !== null ? `${state}, ${formatCost(cost)}` : state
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
      {cost !== null && <span className="text-fg-faint">{formatCost(cost)}</span>}
    </button>
  )
}
