import { useLayoutEffect, useRef } from 'react'
import { ExternalLink, RotateCcw, Square } from 'lucide-react'
import type { OutputLine, ProfileRun } from '../../bindings'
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
    case 'exited':
      return {
        label: run.exitCode === null ? 'Exited' : `Exited with code ${run.exitCode}`,
        tone: run.exitCode ? 'danger' : 'neutral',
        live: false,
      }
    case 'stopped':
      return { label: 'Stopped', tone: 'neutral', live: false }
    case 'failed':
      return { label: 'Failed', tone: 'danger', live: false }
  }
}

const streamColour: Record<OutputLine['stream'], string> = {
  stdout: 'text-fg-secondary',
  stderr: 'text-warn',
  system: 'text-fg-faint',
}

/**
 * A profile run's live output: its state, port and URL on top, the lines
 * underneath, following new ones unless you've scrolled up to read. Stop
 * while it runs; run it again once it's ended.
 */
export function RunOutput({
  run,
  lines,
  onStop,
  stopping = false,
  onOpenUrl,
  onRunAgain,
  className,
}: {
  run: ProfileRun
  lines: OutputLine[]
  onStop?: () => void
  stopping?: boolean
  onOpenUrl?: (url: string) => void
  onRunAgain?: () => void
  className?: string
}) {
  const state = runState(run)
  const scroller = useRef<HTMLDivElement>(null)
  const stick = useRef(true)

  useLayoutEffect(() => {
    const el = scroller.current
    if (el && stick.current) el.scrollTop = el.scrollHeight
  }, [lines.length])

  return (
    <section aria-label={`${run.profileName} output`} className={cx('flex flex-col border border-line bg-canvas/60', className)}>
      <header className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-line px-3 py-2">
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <StatusDot tone={state.tone} />
          <span className="truncate text-sm text-fg">{run.profileName}</span>
          <span className={cx('text-xs', state.tone === 'danger' ? 'text-danger' : 'text-fg-muted')}>{state.label}</span>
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
        {lines.length === 0 ? (
          <p className="text-fg-faint">{state.live ? 'Waiting for output…' : 'No output.'}</p>
        ) : (
          lines.map((l) => (
            <div key={l.seq} className={cx('break-all whitespace-pre-wrap', streamColour[l.stream])}>
              {l.stream === 'system' ? `› ${l.text}` : l.text || ' '}
            </div>
          ))
        )}
      </div>
    </section>
  )
}
