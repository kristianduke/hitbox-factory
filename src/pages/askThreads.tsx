import { createContext, useContext, useEffect, useState, useSyncExternalStore, type ReactNode } from 'react'
import { useQueryClient, type QueryClient } from '@tanstack/react-query'
import type { AskConversation, AskTurn } from '../bindings'
import {
  askConversationsQuery,
  askProject,
  cancelQuestion,
  deleteAskConversation,
  keys,
  listAskTurns,
} from '../api/queries'
import { errorMessage } from '../api/client'

export type Result = { answer: string } | { error: string } | 'cancelled' | 'pending'

/** One question and what came of it. */
export interface Turn {
  id: string
  question: string
  result: Result
}

/** A project's Ask thread: the open conversation, what's been said in it, and the unsent draft. */
export interface Thread {
  /** The open conversation. A new one is saved with its first question. */
  conversationId: string
  turns: Turn[]
  draft: string
  /** Edit mode: questions sent while on let the agent change files. Off until switched on; kept for the app session. */
  edit: boolean
  /** The request id of the question in flight; null once it's answered or cancelled. */
  asking: string | null
  /** Its saved turns (or, on first open, which conversation it is) are still loading. */
  loading: boolean
  /** Why its saved turns couldn't be read. */
  error: string | null
}

const EMPTY: Thread = { conversationId: '', turns: [], draft: '', edit: false, asking: null, loading: true, error: null }

/** A saved turn as the thread shows it: neither answer nor error means it was cancelled. */
function toTurn(t: AskTurn): Turn {
  const result: Result = t.answer != null ? { answer: t.answer } : t.error != null ? { error: t.error } : 'cancelled'
  return { id: t.id, question: t.question, result }
}

/**
 * The Ask threads, one per project, for the life of the app session. Kept
 * above the routes so leaving the tab or the project neither loses a thread
 * nor stops a question in flight: its answer lands in its own thread. The
 * backend saves every conversation; a project's thread opens on the one asked
 * in last, and switching, starting a new one or deleting the open one stops
 * the question in flight.
 */
class AskThreads {
  private threads = new Map<string, Thread>()
  private listeners = new Set<() => void>()

  constructor(private qc: QueryClient) {}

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

  private settle(projectId: string, id: string, result: Result) {
    this.update(projectId, (t) => {
      // Cancelled meanwhile: the late answer is dropped.
      if (!t.turns.some((x) => x.id === id && x.result === 'pending')) return t
      return {
        ...t,
        turns: t.turns.map((x) => (x.id === id ? { ...x, result } : x)),
        asking: t.asking === id ? null : t.asking,
      }
    })
    void this.qc.invalidateQueries({ queryKey: keys.askConversations(projectId) })
  }

  /** First visit this session: open the conversation asked in last, or a new one. */
  load(projectId: string) {
    if (this.threads.has(projectId)) return
    this.update(projectId, () => EMPTY)
    this.qc.fetchQuery(askConversationsQuery(projectId)).then(
      (list) => (list.length > 0 ? this.open(projectId, list[0].id) : this.fresh(projectId)),
      () => this.fresh(projectId),
    )
  }

  /** Open a saved conversation; new questions continue it. */
  open(projectId: string, conversationId: string) {
    const current = this.get(projectId)
    if (current.conversationId === conversationId && !current.error) return
    this.stop(projectId)
    this.update(projectId, (t) => ({ ...t, conversationId, turns: [], asking: null, loading: true, error: null }))
    const done = (change: Partial<Thread>) =>
      this.update(projectId, (t) => (t.conversationId === conversationId ? { ...t, ...change, loading: false } : t))
    listAskTurns(conversationId).then(
      (turns) => done({ turns: turns.map(toTurn) }),
      (e) => done({ error: errorMessage(e) }),
    )
  }

  /** Start a new conversation: an empty thread, and an agent that remembers nothing. */
  fresh(projectId: string) {
    this.stop(projectId)
    this.update(projectId, (t) => ({
      ...t,
      conversationId: crypto.randomUUID(),
      turns: [],
      asking: null,
      loading: false,
      error: null,
    }))
  }

  /** Delete a saved conversation and its turns. Deleting the open one opens the next, or a new one. */
  async remove(projectId: string, conversationId: string) {
    if (this.get(projectId).conversationId === conversationId) this.stop(projectId)
    await deleteAskConversation(conversationId)
    const key = keys.askConversations(projectId)
    const left = (this.qc.getQueryData<AskConversation[]>(key) ?? []).filter((c) => c.id !== conversationId)
    this.qc.setQueryData(key, left)
    void this.qc.invalidateQueries({ queryKey: key })
    if (this.get(projectId).conversationId !== conversationId) return
    if (left.length > 0) this.open(projectId, left[0].id)
    else this.fresh(projectId)
  }

  setDraft(projectId: string, draft: string) {
    this.update(projectId, (t) => ({ ...t, draft }))
  }

  setEdit(projectId: string, edit: boolean) {
    this.update(projectId, (t) => ({ ...t, edit }))
  }

  send(projectId: string) {
    const { draft, asking, loading, conversationId, edit } = this.get(projectId)
    const question = draft.trim()
    if (!question || asking || loading) return
    const id = crypto.randomUUID()
    this.update(projectId, (t) => ({
      ...t,
      draft: '',
      asking: id,
      turns: [...t.turns, { id, question, result: 'pending' }],
    }))
    // A new conversation shows in the list straight away; the backend's title follows.
    this.qc.setQueryData<AskConversation[]>(keys.askConversations(projectId), (list) => {
      if (!list || list.some((c) => c.id === conversationId)) return list
      const now = Date.now()
      return [{ id: conversationId, projectId, title: question.split('\n')[0], createdAt: now, updatedAt: now }, ...list]
    })
    askProject(projectId, conversationId, question, id, edit).then(
      (turn) => this.settle(projectId, id, toTurn(turn).result),
      (e) => this.settle(projectId, id, { error: errorMessage(e) }),
    )
  }

  /** Stop the question in flight. The conversation goes on from the last answer. */
  stop(projectId: string) {
    const id = this.get(projectId).asking
    if (!id) return
    cancelQuestion(id).catch(() => {})
    this.settle(projectId, id, 'cancelled')
  }
}

const Context = createContext<AskThreads | null>(null)

export function AskThreadsProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient()
  const [threads] = useState(() => new AskThreads(qc))
  return <Context.Provider value={threads}>{children}</Context.Provider>
}

/** A project's Ask thread and what can be done to it. */
export function useAskThread(projectId: string) {
  const threads = useContext(Context)
  if (!threads) throw new Error('useAskThread needs an AskThreadsProvider.')
  const thread = useSyncExternalStore(threads.subscribe, () => threads.get(projectId))
  useEffect(() => threads.load(projectId), [threads, projectId])
  return {
    ...thread,
    setDraft: (draft: string) => threads.setDraft(projectId, draft),
    setEdit: (edit: boolean) => threads.setEdit(projectId, edit),
    send: () => threads.send(projectId),
    stop: () => threads.stop(projectId),
    open: (conversationId: string) => threads.open(projectId, conversationId),
    fresh: () => threads.fresh(projectId),
    remove: (conversationId: string) => threads.remove(projectId, conversationId),
  }
}
