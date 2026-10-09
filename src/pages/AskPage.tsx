import { useEffect, useRef, useState } from 'react'
import { MessageCircleQuestion, Send, Square } from 'lucide-react'
import { useParams } from 'react-router'
import { errorMessage } from '../api/client'
import { useAskProject, useCancelQuestion } from '../api/queries'
import { Button } from '../components/ui/Button'
import { fieldClass } from '../components/ui/Field'
import { Spinner } from '../components/ui/Loading'
import { Markdown } from '../components/ui/Markdown'
import { cx } from '../lib/cx'

type Result = { answer: string } | { error: string } | 'cancelled' | 'pending'

/** One question and what came of it. */
interface Turn {
  id: string
  question: string
  result: Result
}

/**
 * Ask: questions about the project, answered by an agent that reads the
 * repository and changes nothing. Shown as a chat thread, but each question is
 * answered on its own: the agent doesn't see earlier turns. One question at a
 * time; leaving the tab stops one in flight.
 */
export function AskPage() {
  const { projectId = '' } = useParams()
  const ask = useAskProject(projectId)
  const cancel = useCancelQuestion()
  const [question, setQuestion] = useState('')
  const [turns, setTurns] = useState<Turn[]>([])
  // The request id of the question in flight; null once it's answered or cancelled.
  const [asking, setAsking] = useState<string | null>(null)
  const requestId = useRef<string | null>(null)
  const thread = useRef<HTMLDivElement>(null)

  const { mutate: stop } = cancel
  useEffect(
    () => () => {
      if (requestId.current) stop(requestId.current)
    },
    [stop],
  )

  // Follow the newest message: a question going in, and its answer arriving.
  useEffect(() => {
    const el = thread.current
    if (el) el.scrollTop = el.scrollHeight
  }, [turns])

  function settle(id: string, result: Result) {
    setTurns((all) => all.map((t) => (t.id === id ? { ...t, result } : t)))
  }

  function send() {
    const text = question.trim()
    if (!text || asking) return
    const id = crypto.randomUUID()
    requestId.current = id
    setAsking(id)
    setQuestion('')
    setTurns((all) => [...all, { id, question: text, result: 'pending' }])
    ask.mutate(
      { question: text, requestId: id },
      {
        onSuccess: (answer) => {
          if (requestId.current !== id) return
          settle(id, { answer })
        },
        onError: (e) => {
          if (requestId.current !== id) return
          settle(id, { error: errorMessage(e) })
        },
        onSettled: () => {
          if (requestId.current !== id) return
          requestId.current = null
          setAsking(null)
        },
      },
    )
  }

  function stopAsking() {
    const id = requestId.current
    if (!id) return
    cancel.mutate(id)
    requestId.current = null
    setAsking(null)
    settle(id, 'cancelled')
  }

  return (
    <div className="flex h-full flex-col">
      <header className="shrink-0 border-b border-line bg-canvas/80 px-6 py-3">
        <h1 className="heading text-2xl text-fg">Ask</h1>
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
            onChange={(e) => setQuestion(e.target.value)}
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
            <Button variant="danger" icon={Square} onClick={stopAsking}>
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
