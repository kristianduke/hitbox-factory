import { Fragment, useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  AlertTriangle,
  Bot,
  ChevronRight,
  FileText,
  FilePen,
  Globe,
  ListTodo,
  LoaderCircle,
  Play,
  Plug,
  Search,
  Terminal,
  Wrench,
} from 'lucide-react'
import type { TranscriptItem } from '../../bindings'
import { cx } from '../../lib/cx'
import { Markdown } from '../ui/Markdown'
import { AgentReport } from './AgentReport'
import { formatCost, formatDuration, formatTokens } from './format'

type Item = TranscriptItem
type ToolUse = Extract<Item, { type: 'tool_use' }>
type ToolResult = Extract<Item, { type: 'tool_result' }>

/**
 * A run, step by step: what the agent said, the tools it used (collapsed to
 * one line each, results tucked inside), messages sent to it, and how it
 * ended. `live` adds a working indicator and follows new steps as they
 * arrive, unless you've scrolled up to read. With `times`, each entry shows
 * its local time in a left gutter, and a date line marks each new day.
 */
export function Transcript({
  items,
  times,
  live = false,
  className,
}: {
  items: Item[]
  /** When each item happened (ms since epoch), parallel to `items`. Omit for no timestamps. */
  times?: number[]
  live?: boolean
  className?: string
}) {
  const results = new Map<string, ToolResult>()
  for (const i of items) if (i.type === 'tool_result') results.set(i.toolUseId, i)

  const endRef = useRef<HTMLDivElement>(null)
  const stick = useStickToBottom(endRef, live)
  useLayoutEffect(() => {
    // Only the transcript's own scroller: scrollIntoView would also drag any
    // outer one along (a grid of transcripts, say).
    const scroller = stick.current ? findScroller(endRef.current) : null
    if (scroller) scroller.scrollTop = scroller.scrollHeight
  }, [items.length, stick])

  let firstMessage = true
  let lastDay = ''
  return (
    <div className={cx('flex flex-col gap-2', className)}>
      {items.map((item, i) => {
        const node = render(item, i)
        if (node === null || times?.[i] === undefined) return node
        const at = times[i]
        const day = formatDay(at)
        const newDay = day !== lastDay && lastDay !== ''
        lastDay = day
        return (
          <Fragment key={i}>
            {newDay && <p className="py-1 text-center font-mono text-[11px] text-fg-faint">{day}</p>}
            <div className="flex items-start gap-2">
              <time dateTime={new Date(at).toISOString()} className="w-[8ch] shrink-0 pt-1.5 font-mono text-[11px] text-fg-faint tabular-nums" title={new Date(at).toLocaleString()}>
                {formatClock(at)}
              </time>
              <div className="min-w-0 flex-1">{node}</div>
            </div>
          </Fragment>
        )
      })}
      {live && (
        <p role="status" className="flex items-center gap-2 py-1 text-xs text-fg-faint">
          <LoaderCircle size={13} strokeWidth={1.75} className="animate-spin text-accent" aria-hidden="true" />
          Working…
        </p>
      )}
      <div ref={endRef} />
    </div>
  )

  function render(item: Item, i: number): React.ReactNode {
        switch (item.type) {
          case 'started':
            return <Started key={i} model={item.model} />
          case 'text':
            return (
              <div key={i} className="py-1">
                <Markdown>{item.text}</Markdown>
              </div>
            )
          case 'tool_use':
            return <ToolRow key={i} use={item} result={results.get(item.id)} pending={live && !results.has(item.id)} />
          case 'user_message': {
            const isPrompt = firstMessage
            firstMessage = false
            return <UserMessage key={i} text={item.text} collapsed={isPrompt} />
          }
          case 'finished':
            return <Finished key={i} item={item} />
          case 'notice':
            return (
              <p
                key={i}
                className={cx(
                  'flex items-start gap-2 border px-3 py-2 text-xs whitespace-pre-wrap',
                  item.isError ? 'border-danger-line bg-danger-fill text-danger' : 'border-line text-fg-muted',
                )}
              >
                {item.isError && <AlertTriangle size={13} strokeWidth={1.75} className="mt-px shrink-0" aria-hidden="true" />}
                {item.text}
              </p>
            )
          // Tool results render inside their call; rate limits live in the usage meters.
          default:
            return null
        }
  }
}

const clockFormat = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false })
const dayFormat = new Intl.DateTimeFormat(undefined, { weekday: 'short', day: 'numeric', month: 'short' })
const formatClock = (at: number) => clockFormat.format(at)
const formatDay = (at: number) => dayFormat.format(at)

function Started({ model }: { model: string }) {
  return (
    <p className="flex items-center gap-2 text-[11px] text-fg-faint">
      <Play size={11} strokeWidth={1.75} aria-hidden="true" />
      Session started · <span className="font-mono">{model}</span>
    </p>
  )
}

const toolIcons: [RegExp, React.ComponentType<{ size?: number; strokeWidth?: number; className?: string }>][] = [
  [/^(Read)$/, FileText],
  [/^(Write|Edit|MultiEdit|NotebookEdit)$/, FilePen],
  [/^(Bash|PowerShell)$/, Terminal],
  [/^(Grep|Glob)$/, Search],
  [/^(WebFetch|WebSearch)$/, Globe],
  [/^(Task|Agent)$/, Bot],
  [/^TodoWrite$/, ListTodo],
  [/^mcp__/, Plug],
]
const iconFor = (name: string) => toolIcons.find(([re]) => re.test(name))?.[1] ?? Wrench

function ToolRow({ use, result, pending }: { use: ToolUse; result?: ToolResult; pending: boolean }) {
  const [open, setOpen] = useState(false)
  const Icon = iconFor(use.name)
  const failed = result?.isError
  return (
    <div className={cx('border', failed ? 'border-danger-line' : 'border-line', open ? 'bg-fill' : 'bg-canvas/40')}>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className="flex w-full items-center gap-2 px-2.5 py-1.5 text-left text-xs transition-colors hover:bg-fill"
      >
        <ChevronRight
          size={12}
          strokeWidth={1.75}
          aria-hidden="true"
          className={cx('shrink-0 text-fg-faint transition-transform duration-150', open && 'rotate-90')}
        />
        <Icon size={13} strokeWidth={1.75} aria-hidden="true" className={cx('shrink-0', failed ? 'text-danger' : 'text-fg-muted')} />
        <span className="min-w-0 flex-1 truncate font-mono text-fg-secondary">{use.summary}</span>
        {pending && <LoaderCircle size={12} strokeWidth={1.75} aria-label="Running" className="shrink-0 animate-spin text-fg-faint" />}
        {failed && <span className="shrink-0 text-[10px] font-medium uppercase tracking-wider text-danger">Error</span>}
      </button>
      {open && (
        <div className="flex flex-col gap-2 border-t border-line p-2.5">
          <Pre label="Input">{use.input}</Pre>
          {result ? <Pre label={failed ? 'Error' : 'Result'}>{result.content || '(empty)'}</Pre> : <p className="text-xs text-fg-faint">No result yet.</p>}
        </div>
      )}
    </div>
  )
}

function Pre({ label, children }: { label: string; children: string }) {
  return (
    <div>
      <p className="mb-1 text-[10px] font-medium uppercase tracking-wider text-fg-faint">{label}</p>
      <pre className="max-h-64 overflow-auto border border-line bg-canvas/80 p-2 font-mono text-[11px] leading-relaxed whitespace-pre-wrap text-fg-secondary">
        {children}
      </pre>
    </div>
  )
}

function UserMessage({ text, collapsed: startCollapsed }: { text: string; collapsed: boolean }) {
  const [collapsed, setCollapsed] = useState(startCollapsed)
  return (
    <div className="ml-8 border border-line-strong bg-raised/60 px-3 py-2">
      <div className="flex items-center justify-between gap-2">
        <p className="text-[10px] font-medium uppercase tracking-wider text-fg-faint">
          {startCollapsed ? 'Prompt sent' : 'You'}
        </p>
        {startCollapsed && (
          <button type="button" onClick={() => setCollapsed((c) => !c)} className="text-[11px] text-fg-muted hover:text-fg">
            {collapsed ? 'Show' : 'Hide'}
          </button>
        )}
      </div>
      {collapsed ? (
        <p className="mt-1 line-clamp-2 text-xs text-fg-muted">{text}</p>
      ) : (
        <Markdown className="mt-1">{text}</Markdown>
      )}
    </div>
  )
}

function Finished({ item }: { item: Extract<Item, { type: 'finished' }> }) {
  const { usage, report } = item
  const tone = item.isError ? 'danger' : report?.status === 'needs_input' ? 'warn' : 'accent'
  const title = item.isError ? 'Run failed' : report?.status === 'needs_input' ? 'Stopped with questions' : report ? 'Work complete' : 'Run ended'
  return (
    <section
      className={cx(
        'mt-2 border p-3',
        tone === 'danger' ? 'border-danger-line' : tone === 'warn' ? 'border-warn-line' : 'border-accent-line',
      )}
    >
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <h3
          className={cx(
            'text-xs font-medium uppercase tracking-wider',
            tone === 'danger' ? 'text-danger' : tone === 'warn' ? 'text-warn' : 'text-accent',
          )}
        >
          {title}
        </h3>
        <p className="flex flex-wrap gap-x-3 font-mono text-[11px] text-fg-faint">
          <span title="Cost">{formatCost(usage.costUsd)}</span>
          <span title="Tokens in / out">
            {formatTokens(usage.inputTokens + usage.cacheReadTokens + usage.cacheWriteTokens)} in · {formatTokens(usage.outputTokens)} out
          </span>
          <span>{usage.numTurns} turns</span>
          <span>{formatDuration(usage.durationMs)}</span>
        </p>
      </div>
      {item.errors.length > 0 && <p className="mb-2 text-sm text-danger">{item.errors.join(' · ')}</p>}
      {report && <AgentReport report={report} />}
      {item.permissionDenials.length > 0 && (
        <p className="mt-3 text-xs text-warn">
          Blocked by the permission profile: {item.permissionDenials.map((d) => <code key={d} className="ml-1 font-mono">{d}</code>)}
        </p>
      )}
    </section>
  )
}

/**
 * Follow new content while the reader is at the bottom; stop following as
 * soon as they scroll up, and pick it up again when they return.
 */
function useStickToBottom(endRef: React.RefObject<HTMLDivElement | null>, live: boolean) {
  const stick = useRef(live)
  useEffect(() => {
    stick.current = live
    const scroller = findScroller(endRef.current)
    if (!scroller || !live) return
    const onScroll = () => {
      stick.current = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 80
    }
    scroller.addEventListener('scroll', onScroll, { passive: true })
    return () => scroller.removeEventListener('scroll', onScroll)
  }, [live, endRef])
  return stick
}

function findScroller(el: HTMLElement | null): HTMLElement | null {
  for (let n = el?.parentElement; n; n = n.parentElement) {
    const o = getComputedStyle(n).overflowY
    if (o === 'auto' || o === 'scroll') return n
  }
  return null
}
