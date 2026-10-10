import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { commands } from '../bindings'
import type {
  BatchPatch,
  Card,
  CardPatch_Deserialize as CardPatch,
  CardStatus,
  CheckpointPatch_Deserialize as CheckpointPatch,
  NewBatch,
  NewCard,
  NewCheckpoint,
  NewProject,
  ProjectPatch_Deserialize as ProjectPatch,
} from '../bindings'
import { unwrap } from './client'

/**
 * Query keys in one place. Mutations invalidate by prefix: anything under
 * `['projects', id]` refreshes when that project's data changes.
 */
export const keys = {
  projects: ['projects'] as const,
  summaries: ['projects', 'summaries'] as const,
  project: (id: string) => ['projects', id] as const,
  checkpoints: (projectId: string) => ['projects', projectId, 'checkpoints'] as const,
  cards: (projectId: string) => ['projects', projectId, 'cards'] as const,
  batches: (projectId: string) => ['projects', projectId, 'batches'] as const,
  docs: (projectId: string) => ['projects', projectId, 'docs'] as const,
  doc: (projectId: string, path: string) => ['projects', projectId, 'docs', path] as const,
  askConversations: (projectId: string) => ['projects', projectId, 'ask'] as const,
}

// ---------------------------------------------------------------- projects

export function useProjects() {
  return useQuery({ queryKey: keys.projects, queryFn: () => unwrap(commands.listProjects()) })
}

export function useProjectSummaries() {
  return useQuery({ queryKey: keys.summaries, queryFn: () => unwrap(commands.projectSummaries()) })
}

export function useProject(id: string) {
  return useQuery({ queryKey: keys.project(id), queryFn: () => unwrap(commands.getProject(id)) })
}

export function useCreateProject() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (input: NewProject) => unwrap(commands.createProject(input)),
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.projects }),
  })
}

export function useUpdateProject(id: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (patch: ProjectPatch) => unwrap(commands.updateProject(id, patch)),
    onSuccess: (project) => {
      qc.setQueryData(keys.project(id), project)
      // Card codes embed the key, so a key change reaches the cards too.
      qc.invalidateQueries({ queryKey: keys.projects })
    },
  })
}

export function useDeleteProject() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => unwrap(commands.deleteProject(id)),
    onSuccess: (_, id) => {
      qc.removeQueries({ queryKey: keys.project(id) })
      qc.invalidateQueries({ queryKey: keys.projects })
    },
  })
}

export function useInspectRepo() {
  return useMutation({ mutationFn: (path: string) => unwrap(commands.inspectRepo(path)) })
}

/** `git init` a folder, with a first commit. */
export function useInitRepo() {
  return useMutation({ mutationFn: (path: string) => unwrap(commands.initRepo(path)) })
}

// ------------------------------------------------------------- checkpoints

export function useCheckpoints(projectId: string) {
  return useQuery({
    queryKey: keys.checkpoints(projectId),
    queryFn: () => unwrap(commands.listCheckpoints(projectId)),
  })
}

export function useCreateCheckpoint(projectId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (input: NewCheckpoint) => unwrap(commands.createCheckpoint(projectId, input)),
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.checkpoints(projectId) }),
  })
}

export function useUpdateCheckpoint(projectId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ id, patch }: { id: string; patch: CheckpointPatch }) =>
      unwrap(commands.updateCheckpoint(id, patch)),
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.checkpoints(projectId) }),
  })
}

export function useDeleteCheckpoint(projectId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => unwrap(commands.deleteCheckpoint(id)),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: keys.checkpoints(projectId) })
      // Cards in it fell back to no checkpoint.
      qc.invalidateQueries({ queryKey: keys.cards(projectId) })
    },
  })
}

export function useReorderCheckpoints(projectId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (ids: string[]) => unwrap(commands.reorderCheckpoints(projectId, ids)),
    onSuccess: (list) => qc.setQueryData(keys.checkpoints(projectId), list),
  })
}

// ----------------------------------------------------------------- batches

export function useBatches(projectId: string) {
  return useQuery({ queryKey: keys.batches(projectId), queryFn: () => unwrap(commands.listBatches(projectId)) })
}

/** Batching moves cards on or off the board, so both lists refresh. */
function useBatchMutation<V, R>(projectId: string, fn: (vars: V) => Promise<R>) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: fn,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: keys.batches(projectId) })
      qc.invalidateQueries({ queryKey: keys.cards(projectId) })
    },
  })
}

export function useCreateBatch(projectId: string) {
  return useBatchMutation(projectId, (input: NewBatch) => unwrap(commands.createBatch(projectId, input)))
}

export function useUpdateBatch(projectId: string) {
  return useBatchMutation(projectId, ({ id, patch }: { id: string; patch: BatchPatch }) =>
    unwrap(commands.updateBatch(id, patch)),
  )
}

/** Its cards go back to Done. */
export function useDeleteBatch(projectId: string) {
  return useBatchMutation(projectId, (id: string) => unwrap(commands.deleteBatch(id)))
}

export function useAddToBatch(projectId: string) {
  return useBatchMutation(projectId, ({ id, cardIds }: { id: string; cardIds: string[] }) =>
    unwrap(commands.addToBatch(id, cardIds)),
  )
}

/** Back to Done. */
export function useRemoveFromBatch(projectId: string) {
  return useBatchMutation(projectId, (cardIds: string[]) => unwrap(commands.removeFromBatch(cardIds)))
}

// ------------------------------------------------------------------- cards

export function useCards(projectId: string) {
  return useQuery({ queryKey: keys.cards(projectId), queryFn: () => unwrap(commands.listCards(projectId)) })
}

/** Swap one card in the cached list, so an edit shows without a refetch. */
function patchCached(qc: ReturnType<typeof useQueryClient>, card: Card) {
  qc.setQueryData<Card[]>(keys.cards(card.projectId), (list) =>
    list?.map((c) => (c.id === card.id ? card : c)),
  )
}

export function useCreateCard(projectId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (input: NewCard) => unwrap(commands.createCard(projectId, input)),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: keys.cards(projectId) })
      qc.invalidateQueries({ queryKey: keys.summaries })
    },
  })
}

export function useUpdateCard() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ id, patch }: { id: string; patch: CardPatch }) => unwrap(commands.updateCard(id, patch)),
    onSuccess: (card) => patchCached(qc, card),
  })
}

/**
 * Moves are optimistic: the board has already shown the card in its new place
 * by the time this runs. On success the server's list (with renumbered
 * positions) replaces the cache; on failure the cache is rolled back.
 */
export function useMoveCard(projectId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ id, status, index }: { id: string; status: CardStatus; index: number; optimistic: Card[] }) =>
      unwrap(commands.moveCard(id, status, index)),
    onMutate: async ({ optimistic }) => {
      await qc.cancelQueries({ queryKey: keys.cards(projectId) })
      const previous = qc.getQueryData<Card[]>(keys.cards(projectId))
      qc.setQueryData(keys.cards(projectId), optimistic)
      return { previous }
    },
    onError: (_err, _vars, ctx) => {
      if (ctx?.previous) qc.setQueryData(keys.cards(projectId), ctx.previous)
    },
    onSuccess: (list) => {
      qc.setQueryData(keys.cards(projectId), list)
      qc.invalidateQueries({ queryKey: keys.summaries })
    },
  })
}

/**
 * Several cards dropped together: into `status`, side by side in the order
 * given, right after the card `after` (or at the top, with null). One
 * `move_card` each, every one placed after the last, so it works whether
 * they come from another column or are reordered within their own.
 */
export function useMoveCardsTo(projectId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ ids, status, after }: { ids: string[]; status: CardStatus; after: string | null; optimistic: Card[] }) => {
      let list = await unwrap(commands.listCards(projectId))
      let anchor = after
      for (const id of ids) {
        const column = list.filter((c) => c.status === status && c.id !== id).sort((a, b) => a.position - b.position)
        const index = anchor ? column.findIndex((c) => c.id === anchor) + 1 : 0
        list = await unwrap(commands.moveCard(id, status, index))
        anchor = id
      }
      return list
    },
    onMutate: async ({ optimistic }) => {
      await qc.cancelQueries({ queryKey: keys.cards(projectId) })
      qc.setQueryData(keys.cards(projectId), optimistic)
    },
    onSuccess: (list) => qc.setQueryData(keys.cards(projectId), list),
    // Some may have moved before one failed: show what's there now.
    onError: () => qc.invalidateQueries({ queryKey: keys.cards(projectId) }),
    onSettled: () => qc.invalidateQueries({ queryKey: keys.summaries }),
  })
}

export function useDeleteCard(projectId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => unwrap(commands.deleteCard(id)),
    onSuccess: (_, id) => {
      qc.setQueryData<Card[]>(keys.cards(projectId), (list) => list?.filter((c) => c.id !== id))
      qc.invalidateQueries({ queryKey: keys.summaries })
    },
  })
}

/**
 * Generate: an agent writes a card from a short description (and maybe
 * a split into several). Nothing is saved; `useCreateCards` saves the pick.
 */
export function useDraftCards(projectId: string) {
  return useMutation({
    mutationFn: ({ request, checkpointId, requestId }: { request: string; checkpointId: string | null; requestId: string }) =>
      unwrap(commands.draftCards(projectId, checkpointId, request, requestId)),
  })
}

export function useCancelCardDraft() {
  return useMutation({ mutationFn: (requestId: string) => unwrap(commands.cancelCardDraft(requestId)) })
}

/**
 * Ask: an agent reads the repository and answers a question, in markdown.
 * Read-only. The question goes in `conversationId`, saved as a new one if
 * it's new, and continues its session; the turn is saved under `requestId`.
 * Plain functions, not mutations: the Ask thread outlives the page (see
 * askThreads).
 */
export function askProject(projectId: string, conversationId: string, question: string, requestId: string, edit: boolean) {
  return unwrap(commands.askProject(projectId, conversationId, question, requestId, edit))
}

/** The project's saved Ask conversations, the one asked in last first. */
export function askConversationsQuery(projectId: string) {
  return {
    queryKey: keys.askConversations(projectId),
    queryFn: () => unwrap(commands.listAskConversations(projectId)),
  }
}

export function useAskConversations(projectId: string) {
  return useQuery(askConversationsQuery(projectId))
}

export function listAskTurns(conversationId: string) {
  return unwrap(commands.listAskTurns(conversationId))
}

export function deleteAskConversation(id: string) {
  return unwrap(commands.deleteAskConversation(id))
}

export function cancelQuestion(requestId: string) {
  return unwrap(commands.cancelQuestion(requestId))
}

/**
 * Several new cards, one after another so their numbers follow the given order.
 * `after` lists earlier cards in the same list (by position) that a card waits
 * on, added to its `dependsOn` once those exist.
 */
export function useCreateCards(projectId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (inputs: { input: NewCard; after?: number[] }[]) => {
      const created: Card[] = []
      for (const { input, after = [] } of inputs) {
        const dependsOn = [...(input.dependsOn ?? []), ...after.filter((i) => i < created.length).map((i) => created[i].id)]
        created.push(await unwrap(commands.createCard(projectId, { ...input, dependsOn })))
      }
      return created
    },
    // Settled, not success: a failure part-way still leaves some created.
    onSettled: () => {
      qc.invalidateQueries({ queryKey: keys.cards(projectId) })
      qc.invalidateQueries({ queryKey: keys.summaries })
    },
  })
}

export function useAddAttachments(projectId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ cardId, paths }: { cardId: string; paths: string[] }) =>
      unwrap(commands.addAttachments(cardId, paths)),
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.cards(projectId) }),
  })
}

export function useDeleteAttachment(projectId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => unwrap(commands.deleteAttachment(id)),
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.cards(projectId) }),
  })
}

/** Several cards to one status (multi-select). Not optimistic: the result says what moved. */
export function useMoveCards(projectId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ ids, status }: { ids: string[]; status: CardStatus }) => unwrap(commands.moveCards(ids, status)),
    onSettled: () => {
      qc.invalidateQueries({ queryKey: keys.cards(projectId) })
      qc.invalidateQueries({ queryKey: keys.summaries })
    },
  })
}

// -------------------------------------------------------------------- docs

/** The project's docs tree: `docs/` in the project folder (main). Empty without one. */
export function useDocs(projectId: string) {
  return useQuery({ queryKey: keys.docs(projectId), queryFn: () => unwrap(commands.listDocs(projectId)) })
}

/** One docs page, by its path in the docs folder. Off while there's none to read. */
export function useDoc(projectId: string, path: string | null) {
  return useQuery({
    queryKey: keys.doc(projectId, path ?? ''),
    queryFn: () => unwrap(commands.readDoc(projectId, path!)),
    enabled: path !== null,
  })
}
