import { useEffect, useRef, useState } from 'react'
import { Bot, ChevronRight, CircleAlert, Info, Send, User } from 'lucide-react'
import type { ThreadEntry } from '../../bindings'
import { cx } from '../../lib/cx'
import { Button } from '../ui/Button'
import { fieldClass } from '../ui/Field'
import { Markdown } from '../ui/Markdown'
import { AgentReport } from './AgentReport'
import { formatAgo } from './format'
import { isAsking, whyWaiting } from './waiting'

export type ComposerMode = 'answer' | 'review'

const composerCopy: Record<ComposerMode | 'resume', { label: string; placeholder: string; submit: string }> = {
  answer: {
    label: 'Your answer',
    placeholder: 'Answer the agent’s questions.',
    submit: 'Answer & resume',
  },
  // Needs input without questions: the run ended early.
  resume: {
    label: 'Your message',
    placeholder: 'Resume with a message.',
    submit: 'Resume',
  },
  review: {
    label: 'What needs fixing',
    placeholder: 'Describe what needs fixing.',
    submit: 'Request changes',
  },
}

/**
 * A card's conversation with its agents: their reports and questions, your
 * answers and review notes, and the app's own notes (merged, stopped…).
 *
 * `composer` adds a reply box at the foot, for answering questions, or for
 * sending work back from Review. Clicking one of a question's options drops it
 * into the answer.
 *
 * In `answer` mode (a card in Needs input) what it waits on sits right above
 * the reply box, with older entries folded away: the agent's questions, or,
 * when the run ended without finishing, why. Then the box offers to resume
 * rather than answer.
 *
 * `composer.insert` adds text to the box from outside (AI review findings into
 * Request changes): each new `key` appends its `text` once.
 */
export function Conversation({
  thread,
  composer,
  now,
}: {
  thread: ThreadEntry[]
  composer?: {
    mode: ComposerMode
    onSubmit: (text: string) => void
    pending?: boolean
    insert?: { text: string; key: number }
  }
  /** For stable "x min ago" in stories. */
  now?: number
}) {
  const [text, setText] = useState('')
  const [showEarlier, setShowEarlier] = useState(false)
  const boxRef = useRef<HTMLTextAreaElement>(null)
  const insert = composer?.insert
  const [inserted, setInserted] = useState(insert?.key)
  if (insert && insert.key !== inserted) {
    setInserted(insert.key)
    setText((t) => (t.trim() ? `${t.trimEnd()}\n\n${insert.text}` : insert.text))
  }
  useEffect(() => {
    if (insert?.key === undefined) return
    boxRef.current?.focus()
    boxRef.current?.scrollIntoView({ block: 'nearest' })
  }, [insert?.key])
  const waiting = composer?.mode === 'answer' ? whyWaiting(thread) : null
  const asking = isAsking(waiting)
  const copy = composer ? composerCopy[composer.mode === 'answer' && !asking ? 'resume' : composer.mode] : null
  const split = waiting ? thread.indexOf(waiting) : 0
  const earlier = thread.slice(0, split)
  // Options are only pickable on the latest report, and only while answering.
  const lastReport = [...thread].reverse().find((e) => e.kind === 'report')

  // Agents ask long questions, so an answer refers to them by number, the
  // resumed agent sees its questions numbered the same way.
  function pick(_question: string, option: string, index: number) {
    const many = (lastReport?.report?.questions.length ?? 0) > 1
    const line = many ? `${index + 1}. ${option}` : option
    setText((t) => (t.trim() ? `${t.trimEnd()}\n${line}` : line))
    // Straight into the box, ready to add to it or send it.
    boxRef.current?.focus()
  }

  return (
    <div className="flex flex-col gap-3">
      {thread.length === 0 && !composer && (
        <p className="text-xs text-fg-faint">Nothing yet. Start the card to see the agent’s reports.</p>
      )}

      {earlier.length > 0 && (
        <button
          type="button"
          aria-expanded={showEarlier}
          onClick={() => setShowEarlier((v) => !v)}
          className="flex items-center gap-1 self-start text-xs text-fg-faint transition-colors hover:text-fg-muted"
        >
          <ChevronRight size={13} strokeWidth={1.75} aria-hidden="true" className={cx('transition-transform', showEarlier && 'rotate-90')} />
          {showEarlier ? 'Hide earlier' : `${earlier.length} earlier`}
        </button>
      )}

      {(showEarlier ? thread : thread.slice(split)).map((e) =>
        e === waiting && !asking ? (
          <Stopped key={e.id} entry={e} now={now} />
        ) : (
          <Entry
            key={e.id}
            entry={e}
            now={now}
            onPickOption={composer?.mode === 'answer' && e.id === lastReport?.id ? pick : undefined}
          />
        ),
      )}

      {composer && copy && (
        <form
          className="flex flex-col gap-2"
          onSubmit={(ev) => {
            ev.preventDefault()
            if (!text.trim()) return
            composer.onSubmit(text)
            setText('')
          }}
        >
          <label className="text-xs font-medium uppercase tracking-wider text-fg-muted" htmlFor="conversation-reply">
            {copy.label}
          </label>
          <textarea
            id="conversation-reply"
            ref={boxRef}
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              // Ctrl/⌘+Enter sends the reply, and stops there, so the card editor
              // around it doesn't also treat it as "save".
              if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                e.preventDefault()
                e.stopPropagation()
                e.currentTarget.form?.requestSubmit()
              }
            }}
            placeholder={copy.placeholder}
            rows={3}
            className={cx(fieldClass, 'field-sizing-content min-h-20 resize-y leading-relaxed')}
          />
          <div className="flex justify-end">
            <Button type="submit" variant="accent" size="sm" icon={Send} loading={composer.pending} disabled={!text.trim()}>
              {copy.submit}
            </Button>
          </div>
        </form>
      )}
    </div>
  )
}

/** Why a run ended without finishing, on a card waiting on you. */
function Stopped({ entry: e, now }: { entry: ThreadEntry; now?: number }) {
  return (
    <section aria-label="Why it stopped" className="border border-warn-line bg-warn-fill p-3">
      <div className="mb-2 flex items-center gap-1.5 text-[10px] font-medium uppercase tracking-wider text-warn">
        <CircleAlert size={12} strokeWidth={1.75} aria-hidden="true" />
        Stopped before finishing
        <span className="ml-auto font-normal tracking-normal text-fg-faint normal-case">{formatAgo(e.createdAt, now)}</span>
      </div>
      <Markdown>{e.body}</Markdown>
    </section>
  )
}

function Entry({
  entry: e,
  now,
  onPickOption,
}: {
  entry: ThreadEntry
  now?: number
  onPickOption?: (question: string, option: string, index: number) => void
}) {
  const when = <span className="text-[11px] text-fg-faint">{formatAgo(e.createdAt, now)}</span>

  if (e.kind === 'system') {
    return (
      <div className="flex items-start gap-2 text-xs text-fg-muted">
        <Info size={13} strokeWidth={1.75} className="mt-0.5 shrink-0 text-fg-faint" aria-hidden="true" />
        <div className="min-w-0 flex-1">
          <Markdown className="text-xs text-fg-muted">{e.body}</Markdown>
        </div>
        {when}
      </div>
    )
  }

  const agent = e.kind === 'report'
  return (
    <div className={cx('border p-3', agent ? 'border-line bg-canvas/60' : 'ml-8 border-line-strong bg-raised/60')}>
      <div className="mb-2 flex items-center gap-1.5 text-[10px] font-medium uppercase tracking-wider text-fg-faint">
        {agent ? <Bot size={12} strokeWidth={1.75} aria-hidden="true" /> : <User size={12} strokeWidth={1.75} aria-hidden="true" />}
        {agent ? 'Agent' : e.kind === 'review' ? 'You (changes requested)' : 'You'}
        <span className="ml-auto font-normal tracking-normal normal-case">{when}</span>
      </div>
      {agent && e.report ? (
        <AgentReport report={e.report} onPickOption={onPickOption} />
      ) : (
        <Markdown>{e.body}</Markdown>
      )}
    </div>
  )
}
