import { createContext, useContext, useState, useSyncExternalStore, type ReactNode } from 'react'
import { askProject, cancelQuestion } from '../api/queries'
import { errorMessage } from '../api/client'

export type Result = { answer: string } | { error: string } | 'cancelled' | 'pending'

/** One question and what came of it. */
export interface Turn {
  id: string
  question: string
  result: Result
}

/** A project's Ask thread: what's been said, the unsent draft, and what the agent remembers. */
export interface Thread {
  turns: Turn[]
  draft: string
  /** The request id of the question in flight; null once it's answered or cancelled. */
  asking: string | null
  /** The agent's session, resumed by the next question. */
  sessionId: string | null
}

const EMPTY: Thread = { turns: [], draft: '', asking: null, sessionId: null }

/**
 * The Ask threads, one per project, for the life of the app session. Kept
 * above the routes so leaving the tab or the project neither loses a thread
 * nor stops a question in flight: its answer lands in its own thread.
 */
class AskThreads {
  private threads = new Map<string, Thread>()
  private listeners = new Set<() => void>()

  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => void this.listeners.delete(listener)
  }

  get(projectId: string): Thread {
    return this.threads.get(projectId) ?? EMPTY
  }

  private update(projectId: string, change: (t: Thread) => Thread) {
    this.threads.set(projectId, change(this.get(projectId)))
    this.listeners.forEach((l) => l())
  }

  private settle(projectId: string, id: string, result: Result, sessionId?: string | null) {
    this.update(projectId, (t) => {
      // Cancelled meanwhile: the late answer is dropped.
      if (!t.turns.some((x) => x.id === id && x.result === 'pending')) return t
      return {
        ...t,
        turns: t.turns.map((x) => (x.id === id ? { ...x, result } : x)),
        asking: t.asking === id ? null : t.asking,
        sessionId: sessionId ?? t.sessionId,
      }
    })
  }

  setDraft(projectId: string, draft: string) {
    this.update(projectId, (t) => ({ ...t, draft }))
  }

  send(projectId: string) {
    const { draft, asking, sessionId } = this.get(projectId)
    const question = draft.trim()
    if (!question || asking) return
    const id = crypto.randomUUID()
    this.update(projectId, (t) => ({
      ...t,
      draft: '',
      asking: id,
      turns: [...t.turns, { id, question, result: 'pending' }],
    }))
    askProject(projectId, question, id, sessionId).then(
      (a) => this.settle(projectId, id, { answer: a.answer }, a.sessionId),
      (e) => this.settle(projectId, id, { error: errorMessage(e) }),
    )
  }

  /** Stop the question in flight. The thread goes on from the last answer. */
  stop(projectId: string) {
    const id = this.get(projectId).asking
    if (!id) return
    cancelQuestion(id).catch(() => {})
    this.settle(projectId, id, 'cancelled')
  }

  /** Start over: an empty thread, and an agent that remembers nothing. */
  reset(projectId: string) {
    this.stop(projectId)
    this.update(projectId, () => EMPTY)
  }
}

const Context = createContext<AskThreads | null>(null)

export function AskThreadsProvider({ children }: { children: ReactNode }) {
  const [threads] = useState(() => new AskThreads())
  return <Context.Provider value={threads}>{children}</Context.Provider>
}

/** A project's Ask thread and what can be done to it. */
export function useAskThread(projectId: string) {
  const threads = useContext(Context)
  if (!threads) throw new Error('useAskThread needs an AskThreadsProvider.')
  const thread = useSyncExternalStore(threads.subscribe, () => threads.get(projectId))
  return {
    ...thread,
    setDraft: (draft: string) => threads.setDraft(projectId, draft),
    send: () => threads.send(projectId),
    stop: () => threads.stop(projectId),
    reset: () => threads.reset(projectId),
  }
}
