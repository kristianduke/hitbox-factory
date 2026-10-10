import { useEffect, useRef } from 'react'
import { MessageCircleQuestion, MessageSquare, Plus, Send, Square, Trash2 } from 'lucide-react'
import { useParams } from 'react-router'
import { errorMessage } from '../api/client'
import { useAskConversations } from '../api/queries'
import { Button } from '../components/ui/Button'
import { fieldClass } from '../components/ui/Field'
import { Toggle } from '../components/ui/Toggle'
import { Spinner } from '../components/ui/Loading'
import { Markdown } from '../components/ui/Markdown'
import { useToast } from '../components/ui/Toast'
import { cx } from '../lib/cx'
import { useAskThread, type Result } from './askThreads'

/**
 * Ask: questions about the project, answered by an agent that reads the
 * repository and, unless Edit is on, changes nothing. Conversations are saved per project and
 * listed in the side panel; the thread shows the open one, kept for the app
 * session (see askThreads): leaving the tab or the project doesn't lose it or
 * stop a question in flight. The agent resumes its session for each question,
 * so it sees the earlier turns. One question at a time.
 */
export function AskPage() {
  const { projectId = '' } = useParams()
  const ask = useAskThread(projectId)
  const { turns, draft: question, asking, loading, error, edit, setEdit, setDraft, send, stop } = ask
  const toast = useToast()
  const thread = useRef<HTMLDivElement>(null)

  // Follow the newest message: a question going in, and its answer arriving.
  useEffect(() => {
    const el = thread.current
    if (el) el.scrollTop = el.scrollHeight
  }, [turns])

  return (
    <div className="flex h-full flex-col">
      <header className="shrink-0 border-b border-line bg-canvas/80 px-6 py-3">
        <h1 className="heading text-2xl text-fg">Ask</h1>
      </header>

      <div className="flex min-h-0 flex-1">
        <Conversations
          projectId={projectId}
          openId={ask.conversationId}
          onOpen={ask.open}
          onNew={ask.fresh}
          onDelete={(id) => ask.remove(id).catch((e) => toast.error(errorMessage(e)))}
        />

        <div className="flex min-w-0 flex-1 flex-col">
          <div ref={thread} className="min-h-0 flex-1 overflow-y-auto px-6 py-6">
            {loading ? (
              <Spinner label="Loading conversation…" />
            ) : error ? (
              <p className="border border-danger-line bg-danger-fill px-4 py-2.5 text-sm text-danger">{error}</p>
            ) : turns.length === 0 ? (
              <div className="flex h-full flex-col items-center justify-center text-center">
                <MessageCircleQuestion size={28} strokeWidth={1.5} className="text-fg-faint" aria-hidden="true" />
                <p className="mt-3 max-w-md text-sm text-fg-muted">
                  Questions about the code. An agent reads the repository to answer. It changes nothing unless Edit is on.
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
                <Button type="submit" variant="primary" icon={Send} disabled={loading || !question.trim()}>
                  Send
                </Button>
              )}
            </div>
            <div className="mx-auto mt-1.5 flex max-w-3xl items-center justify-between gap-4">
              <p className="text-[11px] text-fg-faint">Enter to send, Shift+Enter for a new line.</p>
              <div className="flex items-center gap-2">
                {edit && (
                  <p className="border border-warn-line bg-warn-fill px-2 py-0.5 text-[11px] text-warn">
                    Edit is on: the agent can change files.
                  </p>
                )}
                <span className="text-xs text-fg-secondary">Edit</span>
                <Toggle label="Edit mode" checked={edit} onChange={setEdit} />
              </div>
            </div>
          </form>
        </div>
      </div>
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

/** The project's saved conversations, newest first. Hovering a row offers delete. */
function Conversations({
  projectId,
  openId,
  onOpen,
  onNew,
  onDelete,
}: {
  projectId: string
  openId: string
  onOpen: (id: string) => void
  onNew: () => void
  onDelete: (id: string) => void
}) {
  const conversations = useAskConversations(projectId)
  return (
    <nav aria-label="Conversations" className="flex w-64 shrink-0 flex-col border-r border-line bg-canvas/60">
      <div className="shrink-0 p-3">
        <Button size="sm" icon={Plus} onClick={onNew} className="w-full">
          New conversation
        </Button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto pb-3">
        {conversations.isPending ? (
          <div className="px-4">
            <Spinner label="Loading…" />
          </div>
        ) : conversations.isError ? (
          <p className="mx-3 border border-danger-line bg-danger-fill px-3 py-2 text-xs text-danger">
            {errorMessage(conversations.error)}
          </p>
        ) : conversations.data.length === 0 ? (
          <p className="px-4 text-xs text-fg-faint">No saved conversations yet.</p>
        ) : (
          <ul className="flex flex-col">
            {conversations.data.map((c) => (
              <li key={c.id} className="group/row relative">
                <button
                  type="button"
                  title={c.title}
                  aria-current={c.id === openId ? 'page' : undefined}
                  onClick={() => onOpen(c.id)}
                  className={cx(
                    'flex h-8 w-full items-center gap-1.5 pr-9 pl-4 text-left text-sm transition-colors duration-200',
                    c.id === openId ? 'bg-fill-hover text-fg' : 'text-fg-muted hover:bg-fill hover:text-fg',
                  )}
                >
                  <MessageSquare size={13} strokeWidth={1.75} aria-hidden="true" className="shrink-0" />
                  <span className="truncate">{c.title}</span>
                </button>
                <button
                  type="button"
                  aria-label={`Delete “${c.title}”`}
                  onClick={() => onDelete(c.id)}
                  className="absolute top-1 right-2 flex h-6 w-6 items-center justify-center text-fg-faint opacity-0 transition group-hover/row:opacity-100 hover:text-danger focus-visible:opacity-100"
                >
                  <Trash2 size={13} strokeWidth={1.75} aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </nav>
  )
}
