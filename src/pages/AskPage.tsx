import { useEffect, useRef } from 'react'
import { MessageCircleQuestion, Plus, Send, Square } from 'lucide-react'
import { useParams } from 'react-router'
import { Button } from '../components/ui/Button'
import { fieldClass } from '../components/ui/Field'
import { Spinner } from '../components/ui/Loading'
import { Markdown } from '../components/ui/Markdown'
import { cx } from '../lib/cx'
import { useAskThread, type Result } from './askThreads'

/**
 * Ask: questions about the project, answered by an agent that reads the
 * repository and changes nothing. A chat thread, one per project, kept for the
 * app session (see askThreads): leaving the tab or the project doesn't lose it
 * or stop a question in flight. The agent resumes its session for each
 * question, so it sees the earlier turns. One question at a time.
 */
export function AskPage() {
  const { projectId = '' } = useParams()
  const { turns, draft: question, asking, setDraft, send, stop, reset } = useAskThread(projectId)
  const thread = useRef<HTMLDivElement>(null)

  // Follow the newest message: a question going in, and its answer arriving.
  useEffect(() => {
    const el = thread.current
    if (el) el.scrollTop = el.scrollHeight
  }, [turns])

  return (
    <div className="flex h-full flex-col">
      <header className="shrink-0 border-b border-line bg-canvas/80 px-6 py-3">
        <div className="flex items-center justify-between gap-3">
          <h1 className="heading text-2xl text-fg">Ask</h1>
          {turns.length > 0 && (
            <Button size="sm" icon={Plus} onClick={reset}>
              New chat
            </Button>
          )}
        </div>
      </header>

      <div ref={thread} className="min-h-0 flex-1 overflow-y-auto px-6 py-6">
        {turns.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center text-center">
            <MessageCircleQuestion size={28} strokeWidth={1.5} className="text-fg-faint" aria-hidden="true" />
            <p className="mt-3 max-w-md text-sm text-fg-muted">
              Questions about the code. An agent reads the repository to answer and changes nothing.
            </p>
          </div>
        ) : (
          <ol aria-label="Conversation" className="mx-auto flex max-w-3xl flex-col gap-6">
            {turns.map((turn) => (
              <li key={turn.id} className="flex flex-col gap-3">
                <p className="max-w-[80%] self-end border border-line bg-fill px-4 py-2.5 text-sm break-words whitespace-pre-wrap text-fg">
                  {turn.question}
                </p>
                <Reply result={turn.result} />
              </li>
            ))}
          </ol>
        )}
      </div>

      <form
        className="shrink-0 border-t border-line bg-canvas/80 px-6 py-3"
        onSubmit={(e) => {
          e.preventDefault()
          send()
        }}
      >
        <div className="mx-auto flex max-w-3xl items-end gap-2">
          <textarea
            aria-label="Question"
            value={question}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault()
                send()
              }
            }}
            rows={1}
            autoFocus
            placeholder="How does the runner pick a worktree?"
            className={cx(fieldClass, 'field-sizing-content max-h-40 min-h-10 flex-1 resize-none leading-relaxed')}
          />
          {asking ? (
            <Button variant="danger" icon={Square} onClick={stop}>
              Stop
            </Button>
          ) : (
            <Button type="submit" variant="primary" icon={Send} disabled={!question.trim()}>
              Send
            </Button>
          )}
        </div>
        <p className="mx-auto mt-1.5 max-w-3xl text-[11px] text-fg-faint">Enter to send, Shift+Enter for a new line.</p>
      </form>
    </div>
  )
}

/** The assistant's side of a turn: waiting, answered, cancelled or failed. */
function Reply({ result }: { result: Result }) {
  if (result === 'pending') {
    return (
      <div className="self-start border border-line bg-canvas/60 px-4 py-3">
        <Spinner label="Reading the repository." />
      </div>
    )
  }
  if (result === 'cancelled') {
    return (
      <p className="self-start border border-line bg-canvas/60 px-4 py-2.5 text-sm text-fg-muted">
        Cancelled.
      </p>
    )
  }
  if ('error' in result) {
    return (
      <p className="self-start border border-danger-line bg-danger-fill px-4 py-2.5 text-xs text-danger">
        {result.error}
      </p>
    )
  }
  return (
    <section aria-label="Answer" className="border border-line bg-canvas/60 p-4 text-sm text-fg">
      <Markdown>{result.answer}</Markdown>
    </section>
  )
}
