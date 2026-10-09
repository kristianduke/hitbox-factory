import type { ThreadEntry } from '../../bindings'

/**
 * Why a card is in Needs input, from its thread: the latest entry the agent or
 * the app left. A report means the agent asked; a system note means the run
 * ended without finishing (failed, stopped, the app closed, couldn't start).
 * The backend's `waiting_on` picks the same entry for the Inbox.
 */
export function whyWaiting(thread: ThreadEntry[]): ThreadEntry | null {
  return [...thread].reverse().find((e) => e.kind === 'report' || e.kind === 'system') ?? null
}

/** The agent asked something, rather than its run ending early. */
export function isAsking(waiting: ThreadEntry | null): boolean {
  return waiting?.kind === 'report'
}
