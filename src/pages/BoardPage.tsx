import { useEffect, useMemo, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import {
  AlignLeft,
  Archive,
  ArrowRight,
  CheckCheck,
  CircleAlert,
  Copy,
  Eraser,
  FolderLock,
  GitMerge,
  HelpCircle,
  ListPlus,
  LoaderCircle,
  Lock,
  Maximize2,
  PackagePlus,
  Paperclip,
  Play,
  Sparkles,
  Square,
  Trash2,
  Undo2,
  X,
} from 'lucide-react'
import { useParams, useSearchParams } from 'react-router'
import { errorMessage } from '../api/client'
import {
  useBatches,
  useCards,
  useCheckpoints,
  useDeleteCard,
  useMoveCard,
  useMoveCards,
  useMoveCardsTo,
  useProject,
  useUpdateProject,
} from '../api/queries'
import { cardRunsQuery, isMainDirty, useAttentionCards, useRunActions, useRuns, useStartingCards, useStopRun } from '../api/runs'
import type { Card, CardStatus, Run, StartOutcome } from '../bindings'
import { FollowUpsButton } from '../components/agent/FollowUpsButton'
import { isAsking } from '../components/agent/waiting'
import { KanbanBoard } from '../components/kanban/KanbanBoard'
import type { KanbanColumnData } from '../components/kanban/KanbanBoard'
import { KanbanCard } from '../components/kanban/KanbanCard'
import { Badge } from '../components/ui/Badge'
import { Button } from '../components/ui/Button'
import type { ContextMenuEntry } from '../components/ui/ContextMenu'
import { Dialog } from '../components/ui/Dialog'
import { Skeleton } from '../components/ui/Loading'
import { Segmented } from '../components/ui/Segmented'
import { Select } from '../components/ui/Select'
import { useToast } from '../components/ui/Toast'
import { Toggle } from '../components/ui/Toggle'
import {
  BATCH,
  STATUSES,
  canDiscard,
  canMoveManually,
  folderHolder,
  gateFor,
  kindOf,
  modelLabel,
  onBoard,
  priorityOf,
  queuedMessage,
  statusTitle,
  trackColour,
  tracksOf,
  unfinishedChain,
  waitingOn,
} from '../domain'
import { useCardDensity } from '../lib/cardDensity'
import { cx } from '../lib/cx'
import { useAutoReview } from './AiReviewSection'
import { BatchForm } from './BatchForm'
import type { BatchFormFor } from './BatchForm'
import { CardEditor } from './CardEditor'
import { DiscardDialog } from './DiscardDialog'
import { GenerateDialog } from './GenerateDialog'
import { MainChangesDialog } from './MainChangesDialog'
import type { BlockedAction } from './MainChangesDialog'
import { RevertDialog, canRevert } from './RevertDialog'

type Editing = { kind: 'edit'; id: string } | { kind: 'new' } | null

export function BoardPage() {
  const { projectId = '' } = useParams()
  const project = useProject(projectId)
  const cards = useCards(projectId)
  const checkpoints = useCheckpoints(projectId)
  // Loaded up front, so a card's "Add to batch" can offer the latest straight away.
  useBatches(projectId)
  const move = useMoveCard(projectId)
  const moveMany = useMoveCards(projectId)
  const moveGroup = useMoveCardsTo(projectId)
  const remove = useDeleteCard(projectId)
  const { start, approve } = useRunActions(projectId)
  const stop = useStopRun()
  // Needs input cards whose agent asked, by the Inbox's rule; the rest of them stopped.
  const attention = useAttentionCards()
  const askingIds = useMemo(
    () => new Set((attention.data ?? []).filter((a) => isAsking(a.waiting)).map((a) => a.card.id)),
    [attention.data],
  )
  const qc = useQueryClient()
  const toast = useToast()
  const [selected, setSelected] = useState<Set<string>>(new Set())
  // Generate, open with this request to start from (null: closed).
  const [making, setMaking] = useState<string | null>(null)
  // Cards dropped from Review onto Done: Done means merged, so ask first.
  const [merging, setMerging] = useState<Card[] | null>(null)
  // The confirmed merges are going through, one at a time.
  const [approving, setApproving] = useState(false)
  // A card whose approve (or revert, or start) was blocked by uncommitted changes in the project folder.
  const [blocked, setBlocked] = useState<{ card: Card; action: BlockedAction } | null>(null)
  const blockedOn = (action: BlockedAction) => (card: Card) => setBlocked({ card, action })
  // Auto-review from a card's menu: the AI review, then the merge if it passes.
  const autoReview = useAutoReview(projectId, blockedOn('approve'))
  const update = useUpdateProject(projectId)
  // Cards already in Review when Auto-review was switched on, waiting on whether to review them too.
  const [reviewWaiting, setReviewWaiting] = useState<Card[] | null>(null)
  // A Done card picked for Revert, waiting on the confirm.
  const [reverting, setReverting] = useState<Card | null>(null)
  // A started card picked for Discard changes, waiting on the confirm.
  const [discarding, setDiscarding] = useState<Card | null>(null)
  // A card picked for Delete from its menu, waiting on the confirm.
  const [deleting, setDeleting] = useState<Card | null>(null)
  // Done cards on their way into a batch.
  const [batching, setBatching] = useState<BatchFormFor | null>(null)
  // Cards being started (from here or the overlay), until the backend says whether they started or queued.
  const starting = useStartingCards()
  // Cards on their way to Queued or Running while cards they depend on haven't started:
  // those cards, and `go`, which does the move once the person has answered.
  const [asking, setAsking] = useState<{ cards: Card[]; deps: Card[]; go: () => Promise<boolean> } | null>(null)

  // Escape clears a selection (when no dialog is open to take the key first).
  useEffect(() => {
    if (selected.size === 0) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented && !document.querySelector('[role="dialog"]')) setSelected(new Set())
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [selected.size])

  function bulk(status: CardStatus) {
    const ids = [...selected]
    moveMany.mutate(
      { ids, status },
      {
        onSuccess: ({ moved, skipped }) => {
          setSelected(new Set())
          const where = statusTitle(status)
          toast.show(
            skipped
              ? `${moved} moved to ${where}; ${skipped} can't go there by hand.`
              : `${moved} card${moved === 1 ? '' : 's'} moved to ${where}.`,
          )
        },
        onError: (e) => toast.error(errorMessage(e)),
      },
    )
  }

  /**
   * Start now, from the card menu or a drop on Running: starts it, or queues
   * it at the agent limit. Null if it failed; 'blocked' if the project folder
   * has uncommitted changes, which opens the resolver.
   */
  function startCard(card: Card, quiet = false): Promise<StartOutcome | 'blocked' | null> {
    return start
      .mutateAsync(card.id)
      .then((r) => {
        if (!quiet)
          r.kind === 'queued'
            ? toast.show(queuedMessage(card.code, r.waitingOn, r.holder))
            : toast.success(`${card.code} handed to an agent.`)
        return r
      })
      .catch((e) => {
        if (isMainDirty(e)) {
          setBlocked({ card, action: 'start' })
          return 'blocked' as const
        }
        toast.error(`Couldn’t start ${card.code}: ${errorMessage(e)}`)
        return null
      })
  }

  /** Start several, in order, with one toast for the lot. False if none started. A dirty project folder stops it there. */
  async function startCards(cards: Card[]) {
    if (cards.length === 1) {
      const r = await startCard(cards[0])
      return r !== null && r !== 'blocked'
    }
    const started: string[] = []
    const queued: string[] = []
    for (const card of cards) {
      const r = await startCard(card, true)
      if (r === 'blocked') break
      if (r) (r.kind === 'queued' ? queued : started).push(card.code)
    }
    if (started.length && queued.length) toast.show(`${started.join(', ')} started; ${queued.join(', ')} queued.`)
    else if (started.length) toast.success(`${started.join(', ')} handed to agents.`)
    else if (queued.length) toast.show(`${queued.join(', ')} queued.`)
    return started.length + queued.length > 0
  }

  /**
   * The cards `cards` depend on, deepest first, when any of them could be
   * started; else none. Cards among `cards` themselves don't count.
   */
  function startableDeps(cards: Card[]) {
    const own = new Set(cards.map((c) => c.id))
    const deps = new Map<string, Card>()
    for (const card of cards) for (const d of unfinishedChain(card, all)) if (!own.has(d.id)) deps.set(d.id, d)
    return [...deps.values()].some((d) => d.status === 'backlog') ? [...deps.values()] : []
  }

  /** Move to Queued or Running (`go` does it), asking first about cards they depend on that haven't started. */
  function beforeStart(cards: Card[], go: () => Promise<boolean>) {
    const deps = startableDeps(cards)
    if (deps.length) setAsking({ cards, deps, go })
    else void go()
  }

  /** Approve and merge each, in turn, then one toast. A dirty project folder stops it there and opens the resolver. */
  async function approveAll(cards: Card[]) {
    setApproving(true)
    const merged: Card[] = []
    const failed: string[] = []
    let stopped: Card | null = null
    for (const card of cards) {
      try {
        await approve.mutateAsync(card.id)
        merged.push(card)
      } catch (e) {
        if (isMainDirty(e)) {
          stopped = card
          break
        }
        failed.push(cards.length === 1 ? errorMessage(e) : `${card.code} (${errorMessage(e)})`)
      }
    }
    setApproving(false)
    setMerging(null)
    const gone = new Set(merged.map((c) => c.id))
    if (gone.size) setSelected((s) => new Set([...s].filter((id) => !gone.has(id))))
    if (stopped) setBlocked({ card: stopped, action: 'approve' })
    if (cards.length === 1) {
      if (merged.length) toast.success(`${merged[0].code} approved and merged.`)
      else if (failed.length) toast.error(`Couldn’t merge: ${failed[0]}`)
      return
    }
    if (merged.length === cards.length) return void toast.success(`${merged.length} cards approved and merged.`)
    const parts = [`${merged.length} of ${cards.length} merged.`]
    if (failed.length) parts.push(`Couldn’t merge ${failed.join(', ')}.`)
    if (stopped) parts.push(`Stopped at ${stopped.code}.`)
    if (failed.length) toast.error(parts.join(' '))
    else toast.show(parts.join(' '))
  }

  /** "Start them too": the card first, then each dependency in start order. The scheduler gates the rest. */
  async function startWithDeps({ deps, go }: NonNullable<typeof asking>) {
    setAsking(null)
    if (!(await go())) return
    const started: string[] = []
    for (const d of deps.filter((d) => d.status === 'backlog')) {
      const r = await startCard(d, true)
      if (r === 'blocked') break
      if (r) started.push(d.code)
    }
    if (started.length) toast.show(`${started.join(', ')} started or queued.`)
  }

  const [density, setDensity] = useCardDensity()
  const detailed = density === 'detailed'
  const [params, setParams] = useSearchParams()
  const [trackFilter, setTrackFilter] = useState('all')
  // The open card lives in the URL (`?card=…`), so other screens can link to it.
  const editing: Editing = params.get('card') === 'new' ? { kind: 'new' } : params.get('card') ? { kind: 'edit', id: params.get('card')! } : null
  const setEditing = (e: Editing) =>
    setParams(e === null ? {} : { card: e.kind === 'new' ? 'new' : e.id }, { replace: e === null })

  const cps = useMemo(() => checkpoints.data ?? [], [checkpoints.data])
  const all = useMemo(() => cards.data ?? [], [cards.data])
  const tracks = useMemo(() => tracksOf(cps), [cps])
  const checkpointById = useMemo(() => new Map(cps.map((c) => [c.id, c])), [cps])
  // The card holding the project folder, which no other folder card can start in until it lets go.
  const holder = project.data ? folderHolder(project.data, all) : undefined

  // What each card's latest finished run left for later, by card id.
  const runs = useRuns(projectId)
  const followUpsByCard = useMemo(() => {
    const latest = new Map<string, Run>()
    for (const r of runs.data ?? []) {
      if (!r.report || r.endedAt === null) continue
      const seen = latest.get(r.cardId)
      if (!seen || r.endedAt > seen.endedAt!) latest.set(r.cardId, r)
    }
    return new Map([...latest].map(([id, r]) => [id, r.report!.followUps]))
  }, [runs.data])

  // Batched cards are off the board, but `all` keeps them: they still count as done for gates.
  const visible = all.filter(
    (c) => onBoard(c) && (trackFilter === 'all' || (c.checkpointId && tracks.get(c.checkpointId)?.id === trackFilter)),
  )

  const columns: KanbanColumnData<Card>[] = STATUSES.map((s) => {
    const items = visible.filter((c) => c.status === s.id).sort((a, b) => a.position - b.position)
    return {
      id: s.id,
      title: s.title,
      accent: s.accent,
      // New cards start in Backlog; nowhere else makes sense to create into.
      addable: s.id === 'backlog',
      items,
      actions:
        s.id === 'review' ? (
          <label className="-my-1 flex items-center gap-1.5 text-[11px] text-fg-faint">
            Auto-review
            <Toggle
              size="sm"
              label="Auto-review"
              title="Cards landing here get the AI review, then merge if it passes."
              checked={project.data?.autoReview ?? false}
              disabled={update.isPending}
              onChange={(on) =>
                update.mutate(
                  { autoReview: on },
                  {
                    onSuccess: () => on && items.length > 0 && setReviewWaiting(items),
                    onError: (e) => toast.error(`Couldn’t save: ${errorMessage(e)}`),
                  },
                )
              }
            />
          </label>
        ) : s.id === 'done' && items.length > 0 ? (
          <Button
            size="sm"
            variant="ghost"
            icon={PackagePlus}
            className="-my-1.5"
            onClick={() =>
              setBatching({
                kind: 'cards',
                cardIds: items.map((c) => c.id),
                title: `${BATCH.One} ${items.length} Done card${items.length === 1 ? '' : 's'}`,
                pick: false,
                choose: items.map((c) => ({ id: c.id, code: c.code, title: c.title })),
              })
            }
          >
            {BATCH.One} these
          </Button>
        ) : undefined,
    }
  })

  const trackOptions = [
    { value: 'all', label: 'All checkpoints' },
    ...Array.from(new Map([...tracks.values()].map((t) => [t.id, t])).values()).map((t) => ({
      value: t.id,
      label: t.name,
      leading: <span aria-hidden="true" className="h-2 w-2 rounded-full" style={{ background: trackColour(t.index) }} />,
    })),
  ]

  if (cards.isPending || project.isPending) {
    return (
      <div className="flex gap-3 p-6">
        {STATUSES.map((s) => (
          <Skeleton key={s.id} className="h-96 w-72 shrink-0" />
        ))}
      </div>
    )
  }

  const editingCard = editing?.kind === 'edit' ? all.find((c) => c.id === editing.id) ?? null : null

  const moveFailed = (status: CardStatus) => (e: unknown) =>
    toast.error(`Couldn’t move to ${statusTitle(status)}: ${errorMessage(e)}`)

  /** A card's right click menu: only what its state lets you do now. */
  function cardMenu(card: Card): ContextMenuEntry[] {
    const targets = STATUSES.filter((s) => s.id !== card.status && canMoveManually(card.status, s.id))
    return [
      { label: 'Open', icon: Maximize2, onSelect: () => setEditing({ kind: 'edit', id: card.id }) },
      ...agentActions(card),
      ...(card.status === 'done'
        ? [
            {
              label: `Add to ${BATCH.one}…`,
              icon: PackagePlus,
              onSelect: () => setBatching({ kind: 'cards', cardIds: [card.id], title: `Add ${card.code} to a ${BATCH.one}`, pick: true }),
            },
          ]
        : []),
      ...(canRevert(card) ? [{ label: 'Revert…', icon: Undo2, onSelect: () => setReverting(card) }] : []),
      ...(canDiscard(card) ? [{ label: 'Discard changes…', icon: Eraser, destructive: true, onSelect: () => setDiscarding(card) }] : []),
      'separator',
      ...targets.map((s) => ({ label: `Move to ${s.title}`, icon: ArrowRight, onSelect: () => moveToEnd(card, s.id) })),
      { label: 'Copy code', icon: Copy, hint: card.code, onSelect: () => copyCode(card) },
      'separator',
      { label: 'Delete', icon: Trash2, destructive: true, onSelect: () => setDeleting(card) },
    ]
  }

  /** Start, approve or stop: the agent work the card's column allows. */
  function agentActions(card: Card): ContextMenuEntry[] {
    switch (card.status) {
      case 'backlog':
      case 'queued':
        return [
          {
            label: 'Start now',
            icon: Play,
            onSelect: () => beforeStart([card], () => startCards([card])),
          },
        ]
      case 'review':
        // The same confirm as a drop on Done.
        return [
          { label: 'Approve & merge', icon: CheckCheck, onSelect: () => setMerging([card]) },
          // Pressing it is the consent: no confirm.
          { label: 'Auto-review', icon: GitMerge, onSelect: () => autoReview.mutate(card) },
        ]
      case 'running':
        return [{ label: 'Stop run', icon: Square, onSelect: () => stopRun(card) }]
      default:
        return []
    }
  }

  /** The board only knows the card; its running run is looked up when asked. */
  function stopRun(card: Card) {
    const fail = (e: unknown) => toast.error(`Couldn’t stop: ${errorMessage(e)}`)
    qc.fetchQuery({ ...cardRunsQuery(card.id), staleTime: 0 }).then((runs) => {
      const run = runs.find((r) => r.status === 'running')
      if (run) stop.mutate(run.id, { onError: fail })
      else toast.show(`${card.code} isn’t running.`)
    }, fail)
  }

  /** Move to another column, at its foot. */
  function moveToEnd(card: Card, status: CardStatus) {
    const index = all.filter((c) => c.status === status).length
    const optimistic = all.map((c) => (c.id === card.id ? { ...c, status, position: index } : c))
    const go = () =>
      move.mutateAsync({ id: card.id, status, index, optimistic }).then(
        () => true,
        (e) => (moveFailed(status)(e), false),
      )
    if (status === 'queued') beforeStart([card], go)
    else void go()
  }

  function copyCode(card: Card) {
    navigator.clipboard.writeText(card.code).then(
      () => toast.show(`${card.code} copied.`),
      () => toast.error('Couldn’t copy to the clipboard.'),
    )
  }

  return (
    <div className="flex h-full flex-col">
      <div className="flex shrink-0 items-center gap-3 px-6 pt-5 pb-3">
        <div className="w-56">
          <Select value={trackFilter} onChange={setTrackFilter} options={trackOptions} aria-label="Filter by track" />
        </div>
        <Segmented
          label="Card size"
          value={density}
          onChange={setDensity}
          options={[
            { value: 'compact', label: 'Compact' },
            { value: 'detailed', label: 'Detailed' },
          ]}
        />
        {selected.size > 0 ? (
          <div role="toolbar" aria-label="Selected cards" className="fade-in flex items-center gap-2">
            <span className="text-xs text-fg-secondary">{selected.size} selected</span>
            <Button size="sm" variant="accent" icon={ListPlus} loading={moveMany.isPending} onClick={() => bulk('queued')}>
              Queue
            </Button>
            <Button size="sm" icon={Archive} loading={moveMany.isPending} onClick={() => bulk('backlog')}>
              Back to backlog
            </Button>
            <Button size="sm" variant="ghost" icon={X} onClick={() => setSelected(new Set())}>
              Clear
            </Button>
          </div>
        ) : (
          <p className="text-xs text-fg-faint">
            Ctrl-click to select several.
          </p>
        )}
      </div>

      <KanbanBoard
        columns={columns}
        className="min-h-0 flex-1 px-6 pb-6"
        canMove={(_card, from, to) =>
          (from === 'review' && to === 'done') ||
          // Onto Running is starting it, from where Start now is offered.
          (to === 'running' && (from === 'backlog' || from === 'queued')) ||
          canMoveManually(from as CardStatus, to as CardStatus)
        }
        // Starting and approving are actions: where the card lands doesn't matter.
        isZoneDrop={(_card, from, to) =>
          (from === 'review' && to === 'done') || (to === 'running' && (from === 'backlog' || from === 'queued'))
        }
        onChange={(cols, m) => {
          // A dragged selection moves as one; once it has, the selection is done with.
          const ids = m.itemIds ?? [m.itemId]
          const dropped = ids.map((id) => all.find((c) => c.id === id)).filter((c): c is Card => !!c)
          if (dropped.length === 0) return false
          const settled = (ok: boolean) => {
            if (ok && m.itemIds) setSelected(new Set())
            return ok
          }
          // Approving merges; until it's confirmed the cards stay in Review.
          if (m.fromColumnId === 'review' && m.toColumnId === 'done') {
            setMerging(dropped)
            return false
          }
          // Starting can't promise Running (at the agent limit it queues), so
          // the cards stay where they are until the backend has placed them.
          if (m.toColumnId === 'running' && m.fromColumnId !== 'running') {
            beforeStart(dropped, async () => settled(await startCards(dropped)))
            return false
          }
          // Queueing asks about their dependencies first; the cards stay put until answered.
          const waits = m.toColumnId === 'queued' && m.fromColumnId !== 'queued' ? startableDeps(dropped) : []
          // The board's view of the filtered columns; fold it back into the full list.
          const placed = new Map<string, { status: CardStatus; position: number }>()
          for (const col of cols) col.items.forEach((c, i) => placed.set(c.id, { status: col.id as CardStatus, position: i }))
          const optimistic = all.map((c) => (placed.has(c.id) ? { ...c, ...placed.get(c.id)! } : c))
          // The filtered view's index → an index in the full column.
          const target = cols.find((c) => c.id === m.toColumnId)?.items ?? []
          const after = target[m.toIndex - 1]
          const fullColumn = all
            .filter((c) => c.status === m.toColumnId && c.id !== m.itemId)
            .sort((a, b) => a.position - b.position)
          const index = after ? fullColumn.findIndex((c) => c.id === after.id) + 1 : 0
          const status = m.toColumnId as CardStatus
          // Several land together after the same card, keeping their order.
          const moved =
            ids.length > 1
              ? () => moveGroup.mutateAsync({ ids, status, after: after?.id ?? null, optimistic })
              : () => move.mutateAsync({ id: m.itemId, status, index, optimistic })
          const go = () =>
            moved().then(
              () => settled(true),
              (e) => (moveFailed(status)(e), false),
            )
          if (waits.length) {
            setAsking({ cards: dropped, deps: waits, go })
            return false
          }
          void go()
        }}
        onOpenCard={(c) => setEditing({ kind: 'edit', id: c.id })}
        selectedIds={selected}
        onSelectionChange={setSelected}
        cardMenu={cardMenu}
        onAddCard={() => setEditing({ kind: 'new' })}
        addActions={[{ label: 'Generate', icon: Sparkles, onSelect: () => setMaking('') }]}
        renderCard={(card) => {
          const cp = card.checkpointId ? checkpointById.get(card.checkpointId) : undefined
          const track = card.checkpointId ? tracks.get(card.checkpointId) : undefined
          const gate = card.status === 'queued' ? gateFor(card.checkpointId, cps, all) : { open: true as const }
          const waits = card.status === 'queued' ? waitingOn(card, all) : []
          const kind = kindOf(card.kind)
          const priority = priorityOf(card.priority)
          return (
            <KanbanCard
              code={card.code}
              title={card.title}
              description={detailed ? card.prompt.split('\n').find((l) => l.trim()) : undefined}
              codeAside={
                card.priority !== 'normal' && (
                  <span className={cx('flex items-center gap-0.5 tracking-normal', priority.colour)} title={`Priority: ${priority.label}`}>
                    <priority.icon size={10} strokeWidth={2} aria-hidden="true" />
                    {priority.label}
                  </span>
                )
              }
              tags={[{ label: kind.label, tone: kind.tone }, ...card.tags.map((t) => ({ label: t.label, tone: t.tone ?? undefined }))]}
              corner={<StatusMark status={card.status} asking={askingIds.has(card.id)} starting={starting.has(card.id)} />}
              footer={
                <span className="flex flex-wrap items-center gap-1.5 text-[11px] text-fg-faint">
                  {cp && track && (
                    <span className="flex items-center gap-1" title={`Checkpoint: ${cp.name}`}>
                      <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full" style={{ background: trackColour(track.index) }} />
                      {cp.name}
                    </span>
                  )}
                  {detailed && <span className="font-mono">{modelLabel(card.model ?? project.data!.defaultModel)}</span>}
                  {!detailed && card.prompt.trim() && (
                    <span className="flex items-center" title="Has a description">
                      <AlignLeft size={11} strokeWidth={1.75} aria-label="Has a description" />
                    </span>
                  )}
                  {card.attachments.length > 0 && (
                    <span className="flex items-center gap-0.5" title={`${card.attachments.length} attachments`}>
                      <Paperclip size={11} strokeWidth={1.75} aria-hidden="true" />
                      {card.attachments.length}
                    </span>
                  )}
                  <FollowUpsButton
                    followUps={followUpsByCard.get(card.id) ?? []}
                    onGenerate={(f) => setMaking(`From ${card.code} (${card.title}): ${f}`)}
                  />
                  {!gate.open && (
                    <Badge tone="warn" icon={Lock} className="normal-case tracking-normal">
                      after {gate.waitingOn.name}
                    </Badge>
                  )}
                  {holder?.id === card.id && card.status !== 'running' && (
                    <span title="Its branch is checked out in the project folder. No other folder card starts until it's approved, moved to Done or discarded.">
                      <Badge tone="warn" icon={FolderLock} className="normal-case tracking-normal">
                        using project folder
                      </Badge>
                    </span>
                  )}
                  {waits.length > 0 && (
                    <span title={`Waits on ${waits.map((w) => `${w.code} ${w.title}`).join(', ')}`}>
                      <Badge tone="warn" icon={Lock} className="normal-case tracking-normal">
                        waits on {waits.map((w) => w.code).join(', ')}
                      </Badge>
                    </span>
                  )}
                </span>
              }
            />
          )
        }}
      />

      <CardEditor
        projectId={projectId}
        open={editing !== null}
        card={editingCard}
        isNew={editing?.kind === 'new'}
        defaultCheckpointId={trackFilter === 'all' ? null : trackFilter}
        onClose={() => setEditing(null)}
        onGenerate={(request) => {
          setEditing(null)
          setMaking(request)
        }}
        onApproveBlocked={blockedOn('approve')}
        onRevertBlocked={blockedOn('revert')}
        onStartBlocked={blockedOn('start')}
      />

      <MainChangesDialog
        projectId={projectId}
        card={blocked?.card ?? null}
        action={blocked?.action}
        onClose={() => setBlocked(null)}
      />

      <RevertDialog
        projectId={projectId}
        card={reverting}
        onClose={() => setReverting(null)}
        onBlocked={blockedOn('revert')}
      />

      <DiscardDialog projectId={projectId} card={discarding} onClose={() => setDiscarding(null)} />

      <BatchForm projectId={projectId} of={batching} onClose={() => setBatching(null)} />

      <GenerateDialog
        projectId={projectId}
        open={making !== null}
        checkpointId={trackFilter === 'all' ? null : trackFilter}
        request={making ?? ''}
        onClose={() => setMaking(null)}
        onCreated={(made) => {
          setMaking(null)
          // One card: open it, to read what was written. Several: they're in Backlog.
          if (made.length === 1) {
            toast.success(`${made[0].code} created.`)
            setEditing({ kind: 'edit', id: made[0].id })
          } else {
            toast.success(`${made.map((c) => c.code).join(', ')} created.`)
          }
        }}
      />

      <Dialog
        open={merging !== null}
        onClose={() => !approving && setMerging(null)}
        title={merging && merging.length > 1 ? `Merge ${merging.length} cards?` : `Merge ${merging?.[0].code ?? 'card'}?`}
        description={
          merging && merging.length > 1
            ? `Their branches merge into ${project.data!.baseBranch} one at a time and the cards move to Done.`
            : `Its branch merges into ${project.data!.baseBranch} and the card moves to Done.`
        }
        footer={
          <>
            <Button variant="ghost" disabled={approving} onClick={() => setMerging(null)}>
              Not yet
            </Button>
            {merging?.length === 1 && (
              <Button
                onClick={() => {
                  setEditing({ kind: 'edit', id: merging[0].id })
                  setMerging(null)
                }}
              >
                Review first
              </Button>
            )}
            <Button
              variant="primary"
              icon={CheckCheck}
              loading={approving}
              onClick={() => merging && void approveAll(merging)}
            >
              Approve & merge
            </Button>
          </>
        }
      >
        {merging && merging.length > 1 && (
          <ul aria-label="Cards to merge" className="flex flex-col divide-y divide-line border border-line bg-canvas/60 text-sm">
            {merging.map((c) => (
              <li key={c.id} className="flex items-baseline gap-2 px-3 py-2">
                <span className="font-mono text-xs text-fg-muted">{c.code}</span>
                <span className="min-w-0 flex-1 truncate">{c.title}</span>
              </li>
            ))}
          </ul>
        )}
      </Dialog>

      <Dialog
        open={reviewWaiting !== null}
        onClose={() => setReviewWaiting(null)}
        title="Auto-review cards already in Review?"
        description="New cards landing in Review get it from now on. These are waiting already."
        footer={
          <>
            <Button variant="ghost" onClick={() => setReviewWaiting(null)}>
              Just new ones
            </Button>
            <Button
              variant="primary"
              icon={GitMerge}
              onClick={() => {
                reviewWaiting?.forEach((c) => autoReview.mutate(c))
                setReviewWaiting(null)
              }}
            >
              Review them too
            </Button>
          </>
        }
      >
        <ul aria-label="Cards in Review" className="flex flex-col divide-y divide-line border border-line bg-canvas/60 text-sm">
          {reviewWaiting?.map((c) => (
            <li key={c.id} className="flex items-baseline gap-2 px-3 py-2">
              <span className="font-mono text-xs text-fg-muted">{c.code}</span>
              <span className="min-w-0 flex-1 truncate">{c.title}</span>
            </li>
          ))}
        </ul>
      </Dialog>

      <Dialog
        open={asking !== null}
        onClose={() => setAsking(null)}
        title="Start what it depends on?"
        description={
          asking && asking.cards.length > 1
            ? `${asking.cards.map((c) => c.code).join(', ')} wait on these cards.`
            : `${asking?.cards[0].code ?? 'This card'} waits on these cards.`
        }
        footer={
          <>
            <Button variant="ghost" onClick={() => setAsking(null)}>
              Cancel
            </Button>
            <Button
              onClick={() => {
                if (!asking) return
                const { go } = asking
                setAsking(null)
                void go()
              }}
            >
              Just this card
            </Button>
            <Button variant="primary" icon={Play} onClick={() => asking && void startWithDeps(asking)}>
              Start them too
            </Button>
          </>
        }
      >
        <ul aria-label="Unfinished cards" className="flex flex-col divide-y divide-line border border-line bg-canvas/60 text-sm">
          {asking?.deps.map((d) => (
            <li key={d.id} className="flex items-baseline gap-2 px-3 py-2">
              <span className="font-mono text-xs text-fg-muted">{d.code}</span>
              <span className="min-w-0 flex-1 truncate">{d.title}</span>
              <span className="shrink-0 text-xs text-fg-faint">{DEP_NOTE[d.status]}</span>
            </li>
          ))}
        </ul>
      </Dialog>

      <Dialog
        open={deleting !== null}
        onClose={() => setDeleting(null)}
        title={`Delete ${deleting?.code ?? 'card'}?`}
        description="This cannot be undone."
        footer={
          <>
            <Button variant="ghost" onClick={() => setDeleting(null)}>
              Cancel
            </Button>
            <Button
              variant="danger"
              icon={Trash2}
              loading={remove.isPending}
              onClick={() => {
                if (!deleting) return
                const card = deleting
                remove.mutate(card.id, {
                  onSuccess: () => {
                    toast.show(`${card.code} deleted.`)
                    setSelected((s) => {
                      const next = new Set(s)
                      next.delete(card.id)
                      return next
                    })
                  },
                  onError: (e) => toast.error(`Couldn’t delete: ${errorMessage(e)}`),
                  onSettled: () => setDeleting(null),
                })
              }}
            >
              Delete
            </Button>
          </>
        }
      />
    </div>
  )
}

/** What becomes of a dependency when "Start them too" is chosen. */
const DEP_NOTE: Record<CardStatus, string> = {
  backlog: 'will start',
  queued: 'already queued',
  running: 'already running',
  needs_input: 'needs input',
  review: 'waiting on review',
  done: '',
}

/** What the card is waiting on, at a glance: an agent, your answer, a stopped run, or nothing. */
function StatusMark({ status, asking, starting }: { status: CardStatus; asking: boolean; starting: boolean }) {
  if (starting) return <Mark tone="accent" icon={Working} text="starting" />
  switch (status) {
    case 'running':
      return <Mark tone="accent" icon={Working} />
    case 'needs_input':
      return asking ? (
        <Mark tone="warn" icon={HelpCircle} text="asked" />
      ) : (
        <Mark tone="warn" icon={CircleAlert} text="stopped" />
      )
    default:
      return null
  }
}

/** Icon and optional word in the tone's text colour, no chip behind them. */
function Mark({
  tone,
  icon: Icon,
  text,
}: {
  tone: 'accent' | 'warn'
  icon: React.ComponentType<{ size?: number }>
  text?: string
}) {
  return (
    <span
      className={cx(
        'inline-flex items-center gap-1 text-[10px] font-medium',
        tone === 'accent' ? 'text-accent' : 'text-warn',
      )}
    >
      <Icon size={11} />
      {text}
    </span>
  )
}

function Working({ size }: { size?: number }) {
  return <LoaderCircle size={size} strokeWidth={2} className="animate-spin" role="img" aria-label="Working" />
}
