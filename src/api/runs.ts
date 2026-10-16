import { useEffect, useMemo, useState } from 'react'
import { useMutation, useMutationState, useQuery, useQueryClient } from '@tanstack/react-query'
import type { QueryClient } from '@tanstack/react-query'
import { commands, events } from '../bindings'
import type { AutoReview, Card, CardDiff, CleanFor, RateLimit, RunEventRecord, SettingsPatch } from '../bindings'
import { ApiError, unwrap } from './client'
import { keys } from './queries'

export const runKeys = {
  all: ['runs'] as const,
  list: (projectId: string | null) => ['runs', 'list', projectId ?? 'all'] as const,
  events: (runId: string) => ['runs', 'events', runId] as const,
  cardRuns: (cardId: string) => ['card', cardId, 'runs'] as const,
  thread: (cardId: string) => ['card', cardId, 'thread'] as const,
  rateLimit: ['rate-limit'] as const,
  settings: ['settings'] as const,
  attention: ['attention'] as const,
  diff: (cardId: string) => ['card', cardId, 'diff'] as const,
  review: (cardId: string) => ['card', cardId, 'review'] as const,
  mainChanges: (projectId: string, purpose: CleanFor) => ['project', projectId, 'main-changes', purpose] as const,
  usage: (since: number) => ['usage', since] as const,
  spend: (projectId: string) => ['usage', 'spend', projectId] as const,
  apiKey: ['settings', 'api-key'] as const,
  claudePath: ['settings', 'claude-path'] as const,
}

export function useRuns(projectId: string | null = null, limit = 100) {
  return useQuery({ queryKey: runKeys.list(projectId), queryFn: () => unwrap(commands.listRuns(projectId, limit)) })
}

/** A card's runs, newest first. Also for fetching outside a component (a menu action). */
export const cardRunsQuery = (cardId: string) => ({
  queryKey: runKeys.cardRuns(cardId),
  queryFn: () => unwrap(commands.listCardRuns(cardId)),
})

export function useCardRuns(cardId: string | undefined) {
  return useQuery({ ...cardRunsQuery(cardId ?? ''), enabled: !!cardId })
}

/** A run's transcript: loaded once, then extended live by `useBackendEvents`. */
export function useRunEvents(runId: string | undefined) {
  return useQuery({
    queryKey: runKeys.events(runId ?? ''),
    queryFn: () => unwrap(commands.listRunEvents(runId!)),
    enabled: !!runId,
    staleTime: Infinity,
  })
}

export function useCardThread(cardId: string | undefined) {
  return useQuery({
    queryKey: runKeys.thread(cardId ?? ''),
    queryFn: () => unwrap(commands.listCardThread(cardId!)),
    enabled: !!cardId,
  })
}

export function useRateLimit() {
  return useQuery({ queryKey: runKeys.rateLimit, queryFn: () => unwrap(commands.getRateLimit()) })
}

export function useSettings() {
  return useQuery({ queryKey: runKeys.settings, queryFn: () => unwrap(commands.getSettings()) })
}

export function useClaudePath() {
  return useQuery({ queryKey: runKeys.claudePath, queryFn: () => unwrap(commands.locateClaude()), retry: false })
}

export function useUpdateSettings() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (patch: SettingsPatch) => unwrap(commands.updateSettings(patch)),
    onSuccess: (s) => {
      qc.setQueryData(runKeys.settings, s)
      qc.invalidateQueries({ queryKey: runKeys.claudePath })
    },
  })
}

/** Everything a run action can change: the card, its runs and thread, the lists. */
function refreshCard(qc: QueryClient, projectId: string, cardId: string) {
  qc.invalidateQueries({ queryKey: keys.cards(projectId) })
  qc.invalidateQueries({ queryKey: keys.summaries })
  qc.invalidateQueries({ queryKey: runKeys.cardRuns(cardId) })
  qc.invalidateQueries({ queryKey: runKeys.thread(cardId) })
  qc.invalidateQueries({ queryKey: runKeys.diff(cardId) })
  qc.invalidateQueries({ queryKey: runKeys.review(cardId) })
  qc.invalidateQueries({ queryKey: ['runs', 'list'] })
  qc.invalidateQueries({ queryKey: runKeys.attention })
  // A finished run has a cost now.
  qc.invalidateQueries({ queryKey: ['usage'] })
}

const startKey = ['runs', 'start']

/** Ids of the cards being started, from anywhere, until the backend says whether they started or queued. */
export function useStartingCards() {
  const ids = useMutationState({
    filters: { mutationKey: startKey, status: 'pending' },
    select: (m) => m.state.variables as string,
  })
  return useMemo(() => new Set(ids), [ids])
}

/** The card actions that start, steer or settle agent work. */
export function useRunActions(projectId: string) {
  const qc = useQueryClient()
  const after = (cardId: string) => () => refreshCard(qc, projectId, cardId)
  return {
    start: useMutation({
      mutationKey: startKey,
      mutationFn: (cardId: string) => unwrap(commands.startCard(cardId)),
      onSettled: (_r, _e, cardId) => after(cardId)(),
    }),
    answer: useMutation({
      mutationFn: ({ cardId, text }: { cardId: string; text: string }) => unwrap(commands.answerCard(cardId, text)),
      onSettled: (_r, _e, v) => after(v.cardId)(),
    }),
    requestChanges: useMutation({
      mutationFn: ({ cardId, text }: { cardId: string; text: string }) => unwrap(commands.requestChanges(cardId, text)),
      onSettled: (_r, _e, v) => after(v.cardId)(),
    }),
    approve: useMutation({
      mutationFn: (cardId: string) => unwrap(commands.approveCard(cardId)),
      onSettled: (_r, _e, cardId) => after(cardId)(),
    }),
    /** Undo a Done card's merge with a new commit on the base branch; back to Backlog. */
    revert: useMutation({
      mutationFn: (cardId: string) => unwrap(commands.revertCard(cardId)),
      onSettled: (_r, _e, cardId) => after(cardId)(),
    }),
    /** Throw away a started card's changes and branch; back to Backlog to start fresh. */
    discard: useMutation({
      mutationFn: (cardId: string) => unwrap(commands.discardCard(cardId)),
      onSettled: (_r, _e, cardId) => after(cardId)(),
    }),
  }
}

/** Approving, reverting or starting failed because the project folder has uncommitted changes: open the resolver. */
export const isMainDirty = (e: unknown) => e instanceof ApiError && e.kind === 'main_dirty'

/** The project folder's uncommitted changes in the way of `purpose`: tracked files for a merge, new ones too for a start. */
export function useMainChanges(projectId: string, purpose: CleanFor, enabled = true) {
  return useQuery({
    queryKey: runKeys.mainChanges(projectId, purpose),
    queryFn: () => unwrap(commands.mainChanges(projectId, purpose)),
    enabled,
  })
}

/** Commit, stash or discard the project folder's changes. Each answers with what's left. */
export function useClearMain(projectId: string, purpose: CleanFor) {
  const qc = useQueryClient()
  const onSuccess = (left: CardDiff) => qc.setQueryData(runKeys.mainChanges(projectId, purpose), left)
  return {
    commit: useMutation({
      mutationFn: (message: string) => unwrap(commands.commitMainChanges(projectId, purpose, message)),
      onSuccess,
    }),
    stash: useMutation({ mutationFn: () => unwrap(commands.stashMainChanges(projectId, purpose)), onSuccess }),
    discard: useMutation({ mutationFn: () => unwrap(commands.discardMainChanges(projectId, purpose)), onSuccess }),
  }
}

/**
 * The AI resolution: an agent commits or stashes the project folder's changes
 * (never discards them). Answers with what it did and what's left. Cancelled
 * or failed part way, it may still have done some: the changes refetch.
 */
export function useResolveMain(projectId: string, purpose: CleanFor) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (requestId: string) => unwrap(commands.resolveMainChanges(projectId, purpose, requestId)),
    onSuccess: (r) => qc.setQueryData(runKeys.mainChanges(projectId, purpose), r.left),
    onError: () => qc.invalidateQueries({ queryKey: runKeys.mainChanges(projectId, purpose) }),
  })
}

export function useCancelMainResolution() {
  return useMutation({ mutationFn: (requestId: string) => unwrap(commands.cancelMainResolution(requestId)) })
}

/** The steps the AI resolution `requestId` has taken so far (`Bash: git add -u`), as they happen. */
export function useMainResolutionSteps(requestId: string | null) {
  const [heard, setHeard] = useState<{ id: string; steps: string[] } | null>(null)
  useEffect(() => {
    if (!requestId) return
    let stop: (() => void) | undefined
    let cancelled = false
    events.mainResolutionStep
      .listen(({ payload }) => {
        if (payload.requestId !== requestId) return
        setHeard((h) => ({ id: requestId, steps: [...(h?.id === requestId ? h.steps : []), payload.step] }))
      })
      .then((u) => (cancelled ? u() : (stop = u)))
      .catch(() => {})
    return () => {
      cancelled = true
      stop?.()
    }
  }, [requestId])
  return heard && heard.id === requestId ? heard.steps : []
}

/** The card's latest AI review, or null if it hasn't had one. */
export function useCardReview(cardId: string | undefined) {
  return useQuery({
    queryKey: runKeys.review(cardId ?? ''),
    queryFn: () => unwrap(commands.cardReview(cardId!)),
    enabled: !!cardId,
  })
}

/**
 * Run the AI reviewer on a card in Review. Answers once it's done (or
 * cancelled, or failed) with the saved review; meanwhile the saved review
 * reads as running.
 */
export function useReviewCard() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (cardId: string) => unwrap(commands.reviewCard(cardId)),
    onSuccess: (review, cardId) => qc.setQueryData(runKeys.review(cardId), review),
    onSettled: (_r, _e, cardId) => {
      qc.invalidateQueries({ queryKey: runKeys.review(cardId) })
      // A finished review has a cost now.
      qc.invalidateQueries({ queryKey: ['usage'] })
    },
  })
}

/**
 * Auto-review a card in Review: the AI review, then Approve & merge when
 * every acceptance item passed and nothing blocking was found. Answers with
 * the saved review and what it did; a `main_dirty` error when uncommitted
 * changes in the project folder stopped the merge. `on` runs even if the
 * caller has unmounted (a merged card leaves Review).
 */
export function useAutoReviewCard(
  projectId: string,
  on?: { onSuccess?: (r: AutoReview, card: Card) => void; onError?: (e: unknown, card: Card) => void },
) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (card: Card) => unwrap(commands.autoReviewCard(card.id)),
    onSuccess: (r, card) => {
      qc.setQueryData(runKeys.review(card.id), r.review)
      on?.onSuccess?.(r, card)
    },
    onError: (e, card) => on?.onError?.(e, card),
    // Ticked items, and maybe a merge: everything about the card.
    onSettled: (_r, _e, card) => refreshCard(qc, projectId, card.id),
  })
}

export function useCancelCardReview() {
  return useMutation({ mutationFn: (cardId: string) => unwrap(commands.cancelCardReview(cardId)) })
}

export function useStopRun() {
  return useMutation({ mutationFn: (runId: string) => unwrap(commands.stopRun(runId)) })
}

export function useSendRunMessage() {
  return useMutation({
    mutationFn: ({ runId, text }: { runId: string; text: string }) => unwrap(commands.sendRunMessage(runId, text)),
  })
}

/**
 * The backend's push events, wired into the query cache. Mount once, high in
 * the tree. Transcript steps are appended in place (keyed by sequence number,
 * so a refetch racing an event can't duplicate a step); card changes refetch
 * whatever shows that card.
 */
export function useBackendEvents() {
  const qc = useQueryClient()
  useEffect(() => {
    const stops: (() => void)[] = []
    let cancelled = false
    const subscribe = async () => {
      try {
        const unlisten = await Promise.all([
          events.runEvent.listen(({ payload }) => {
            const { record } = payload
            qc.setQueryData<RunEventRecord[]>(runKeys.events(record.runId), (list) => {
              if (!list) return list // not loaded: it'll fetch everything when opened
              if (list.some((r) => r.seq === record.seq)) return list
              return [...list, record as RunEventRecord].sort((a, b) => a.seq - b.seq)
            })
          }),
          events.cardChanged.listen(({ payload }) => refreshCard(qc, payload.projectId, payload.cardId)),
          events.rateLimitChanged.listen(({ payload }) => qc.setQueryData<RateLimit | null>(runKeys.rateLimit, payload)),
        ])
        if (cancelled) unlisten.forEach((u) => u())
        else stops.push(...unlisten)
      } catch {
        // Outside Tauri (a plain browser) there are no events to hear.
      }
    }
    void subscribe()
    return () => {
      cancelled = true
      stops.forEach((s) => s())
    }
  }, [qc])
}

/** Cards waiting on you, across projects: the Inbox and its badge. */
export function useAttentionCards() {
  return useQuery({ queryKey: runKeys.attention, queryFn: () => unwrap(commands.listAttentionCards()) })
}

/**
 * What the agent changed on a card. Refreshed with the card (card-changed
 * events invalidate everything under `['card', id]`), and every few seconds
 * while an agent is still writing.
 */
export function useCardDiff(cardId: string | undefined, live = false) {
  return useQuery({
    queryKey: runKeys.diff(cardId ?? ''),
    queryFn: () => unwrap(commands.cardDiff(cardId!)),
    enabled: !!cardId,
    refetchInterval: live ? 5000 : false,
  })
}

export function useUsageRecords(since: number) {
  return useQuery({
    queryKey: runKeys.usage(since),
    queryFn: () => unwrap(commands.usageRecords(since)),
    placeholderData: (previous) => previous,
  })
}

export function useProjectSpend(projectId: string) {
  return useQuery({ queryKey: runKeys.spend(projectId), queryFn: () => unwrap(commands.projectSpend(projectId)) })
}

export function useApiKeyStatus() {
  return useQuery({ queryKey: runKeys.apiKey, queryFn: () => unwrap(commands.apiKeyStatus()) })
}

export function useSetApiKey() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (key: string) => unwrap(commands.setApiKey(key)),
    onSuccess: (status) => qc.setQueryData(runKeys.apiKey, status),
  })
}

export function useClearApiKey() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: () => unwrap(commands.clearApiKey()),
    onSuccess: () => qc.setQueryData(runKeys.apiKey, { set: false, hint: null }),
  })
}
