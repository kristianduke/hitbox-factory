import { ChevronDown, ChevronUp, ChevronsUp, Minus } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import type { CardKind, CardPriority, CardStatus, Checkpoint, PermissionMode, Tag as CardTag } from './bindings'
import type { BadgeTone } from './components/ui/Badge'
import type { SelectOption } from './components/ui/Select'
import type { Tag } from './components/ui/TagInput'

/** Board columns, in order. Status is the column. */
export const STATUSES: { id: CardStatus; title: string; accent?: string; hint: string }[] = [
  { id: 'backlog', title: 'Backlog', hint: 'Planned, not yet handed to an agent.' },
  { id: 'queued', title: 'Queued', accent: 'var(--color-fg-faint)', hint: 'Waiting for a free agent, its checkpoint, or cards it depends on.' },
  { id: 'running', title: 'Running', accent: 'var(--color-accent)', hint: 'An agent is working on it.' },
  { id: 'needs_input', title: 'Needs input', accent: 'var(--color-warn)', hint: 'The agent stopped with questions, or the run failed.' },
  { id: 'review', title: 'Review', accent: '#60a5fa', hint: 'The agent says it’s done. Test it.' },
  { id: 'done', title: 'Done', hint: 'Accepted and merged.' },
]

export const statusTitle = (s: CardStatus) => STATUSES.find((x) => x.id === s)?.title ?? s

/**
 * Which moves a person may make by drag. Mirrors `manual_move_allowed` in
 * src-tauri/src/store.rs. The server enforces it; this keeps the board from
 * offering moves the server will refuse. The board takes two more drops that
 * aren't moves: Review to Done approves, and onto Running starts the card.
 */
export function canMoveManually(from: CardStatus, to: CardStatus): boolean {
  if (from === to) return true
  if (to === 'running') return false
  if ((from === 'backlog' && to === 'queued') || (from === 'queued' && to === 'backlog')) return true
  if (from === 'done' && to === 'backlog') return true
  if ((from === 'needs_input' || from === 'review') && to === 'backlog') return true
  return false
}

export const KINDS: { value: CardKind; label: string; tone: BadgeTone }[] = [
  { value: 'feature', label: 'Feature', tone: 'accent' },
  { value: 'system', label: 'System', tone: 'neutral' },
  { value: 'bug', label: 'Bug', tone: 'danger' },
  { value: 'task', label: 'Task', tone: 'neutral' },
  { value: 'research', label: 'Research', tone: 'warn' },
]
export const kindOf = (k: CardKind) => KINDS.find((x) => x.value === k) ?? KINDS[0]

/** Highest first, the order a picker lists them. */
export const PRIORITIES: { value: CardPriority; label: string; icon: LucideIcon; colour: string }[] = [
  { value: 'urgent', label: 'Urgent', icon: ChevronsUp, colour: 'text-danger' },
  { value: 'high', label: 'High', icon: ChevronUp, colour: 'text-warn' },
  { value: 'normal', label: 'Normal', icon: Minus, colour: 'text-fg-faint' },
  { value: 'low', label: 'Low', icon: ChevronDown, colour: 'text-fg-faint' },
]
export const priorityOf = (p: CardPriority) => PRIORITIES.find((x) => x.value === p) ?? PRIORITIES[2]

/** Model aliases: the CLI resolves each to the latest of that family. */
export const MODELS: SelectOption[] = [
  { value: 'fable', label: 'Fable', description: 'Most capable, for big or ambiguous work' },
  { value: 'opus', label: 'Opus', description: 'Deep reasoning, larger systems' },
  { value: 'sonnet', label: 'Sonnet', description: 'Balanced default for most cards' },
  { value: 'haiku', label: 'Haiku', description: 'Fast and cheap, for small clear tasks' },
]
export const modelLabel = (m: string) => MODELS.find((x) => x.value === m)?.label ?? m

export const EFFORTS: SelectOption[] = [
  { value: 'low', label: 'Low' },
  { value: 'medium', label: 'Medium' },
  { value: 'high', label: 'High' },
  { value: 'xhigh', label: 'Extra high' },
  { value: 'max', label: 'Max' },
]
export const effortLabel = (e: string) => EFFORTS.find((x) => x.value === e)?.label ?? e

export const PERMISSION_MODES: (SelectOption & { value: PermissionMode })[] = [
  {
    value: 'acceptEdits',
    label: 'Edits + allowlisted commands',
    description: 'File edits are automatic; only the commands listed below may run.',
  },
  { value: 'auto', label: 'Automatic', description: 'Claude Code decides. Anything needing approval is refused.' },
  {
    value: 'bypassPermissions',
    label: 'Fully autonomous',
    description: 'No checks at all. Agents can run any command on this machine.',
  },
]

// --------------------------------------------------------------- checkpoints

/**
 * Checkpoints grouped into tracks: a track is a chain that starts at a
 * checkpoint with no link (or a link to a missing one). Tracks run in
 * parallel; within one, each waits on the one it follows.
 */
export interface Track {
  /** The head checkpoint's id. */
  id: string
  name: string
  /** 0-based, in priority order of the heads; drives the track colour. */
  index: number
}

export function tracksOf(checkpoints: Checkpoint[]): Map<string, Track> {
  const byId = new Map(checkpoints.map((c) => [c.id, c]))
  const headOf = (c: Checkpoint): Checkpoint => {
    const seen = new Set<string>()
    let cur = c
    while (cur.afterCheckpointId && byId.has(cur.afterCheckpointId) && !seen.has(cur.id)) {
      seen.add(cur.id)
      cur = byId.get(cur.afterCheckpointId)!
    }
    return cur
  }
  const heads = checkpoints.filter((c) => headOf(c).id === c.id)
  const trackOfHead = new Map(heads.map((h, i) => [h.id, { id: h.id, name: h.name, index: i }]))
  return new Map(checkpoints.map((c) => [c.id, trackOfHead.get(headOf(c).id)!]))
}

/** A small, theme-safe palette for telling tracks apart. */
const TRACK_COLOURS = ['#34d399', '#60a5fa', '#f472b6', '#fbbf24', '#a78bfa', '#22d3ee', '#fb923c']
export const trackColour = (index: number) => TRACK_COLOURS[index % TRACK_COLOURS.length]

/** Done / total cards for a checkpoint, and whether it counts as complete. */
export function checkpointProgress(
  checkpoint: Checkpoint,
  cards: { checkpointId: string | null; status: CardStatus }[],
) {
  const mine = cards.filter((c) => c.checkpointId === checkpoint.id)
  const done = mine.filter((c) => c.status === 'done').length
  const complete = checkpoint.completedOverride || (mine.length > 0 && done === mine.length)
  return { total: mine.length, done, complete }
}

/**
 * Is a card in `checkpointId` free to start? Every checkpoint up its chain must
 * be complete. Mirrors the scheduler's gate (milestone 3).
 */
export function gateFor(
  checkpointId: string | null,
  checkpoints: Checkpoint[],
  cards: { checkpointId: string | null; status: CardStatus }[],
): { open: true } | { open: false; waitingOn: Checkpoint } {
  if (!checkpointId) return { open: true }
  const byId = new Map(checkpoints.map((c) => [c.id, c]))
  const seen = new Set<string>()
  let cur = byId.get(checkpointId)
  while (cur?.afterCheckpointId && !seen.has(cur.id)) {
    seen.add(cur.id)
    const prev = byId.get(cur.afterCheckpointId)
    if (!prev) break
    if (!checkpointProgress(prev, cards).complete) return { open: false, waitingOn: prev }
    cur = prev
  }
  return { open: true }
}

/**
 * The cards `card` depends on that aren't Done yet, in card order. Batched
 * cards stay Done, so they count. Mirrors the scheduler's `waiting_on`.
 */
export function waitingOn<C extends { id: string; number: number; status: CardStatus }>(
  card: { dependsOn: string[] },
  cards: C[],
): C[] {
  return cards.filter((c) => card.dependsOn.includes(c.id) && c.status !== 'done').sort((a, b) => a.number - b.number)
}

/**
 * Every card `card` depends on that isn't Done, directly or further down, with
 * the deepest first: the order to start them in.
 */
export function unfinishedChain<C extends { id: string; number: number; status: CardStatus; dependsOn: string[] }>(
  card: { dependsOn: string[] },
  cards: C[],
): C[] {
  const seen = new Set<string>()
  const order: C[] = []
  const visit = (c: { dependsOn: string[] }) => {
    for (const d of waitingOn(c, cards)) {
      if (seen.has(d.id)) continue
      seen.add(d.id)
      visit(d)
      order.push(d)
    }
  }
  visit(card)
  return order
}

/** Why Start now queued a card: the cards it waits on, the card holding the project folder, or the agent limit. */
export const queuedMessage = (code: string, waitingOn: string[], holder: string | null = null) =>
  waitingOn.length
    ? `${code} queued. Waits on ${waitingOn.join(', ')}.`
    : holder
      ? `${code} queued. ${holder} is using the project folder: approve it, move it to Done or discard its changes.`
      : `${code} queued. Agent limit reached.`

/** Where a card works, as the editor's select values: '' follows the project's Use worktrees. */
export const PLACES: SelectOption[] = [
  { value: 'worktree', label: 'Worktree', description: 'Its own copy, alongside other cards' },
  { value: 'folder', label: 'Project folder', description: 'The folder you have open, one card at a time' },
]
export const placeLabel = (useWorktree: boolean) => (useWorktree ? 'Worktree' : 'Project folder')
export const placeValue = (useWorktree: boolean | null) => (useWorktree === null ? '' : useWorktree ? 'worktree' : 'folder')
export const placeFromValue = (value: string) => (value === '' ? null : value === 'worktree')

/**
 * Whether a card works in the project folder rather than its own worktree: a
 * started card where it started, a new one by its own choice or the project's.
 * Mirrors the scheduler's `uses_folder`.
 */
export function usesFolder(
  project: { repoPath: string; useWorktrees: boolean },
  card: { worktreePath: string | null; useWorktree: boolean | null },
) {
  return card.worktreePath !== null ? card.worktreePath === project.repoPath : !(card.useWorktree ?? project.useWorktrees)
}

/**
 * The card whose branch is checked out in the project folder (it ran there,
 * without a worktree) and isn't Done. No other folder card starts until it
 * lets go. Mirrors the scheduler's `folder_holder`.
 */
export function folderHolder<C extends { status: CardStatus; worktreePath: string | null }>(
  project: { repoPath: string },
  cards: C[],
): C | undefined {
  return cards.find((c) => c.status !== 'done' && c.worktreePath === project.repoPath)
}

/**
 * Whether a card's work can be discarded: it has started and isn't merged.
 * Needs input and Review, or a started card shelved back to Backlog or Queued.
 */
export const canDiscard = (card: { status: CardStatus; branch: string | null; worktreePath: string | null }) =>
  card.status === 'needs_input' ||
  card.status === 'review' ||
  ((card.status === 'backlog' || card.status === 'queued') && !!(card.branch || card.worktreePath))

/**
 * Ids of every card that waits on `cardId`, directly or further down. Making
 * `cardId` depend on any of them would close a loop, which the store refuses.
 */
export function waitingOnCard(cardId: string, cards: { id: string; dependsOn: string[] }[]): Set<string> {
  const found = new Set<string>()
  const todo = [cardId]
  while (todo.length) {
    const cur = todo.pop()!
    for (const c of cards) {
      if (c.dependsOn.includes(cur) && !found.has(c.id)) {
        found.add(c.id)
        todo.push(c.id)
      }
    }
  }
  return found
}

/**
 * Every tag used across `cards`, once each, A to Z, for the tag field to offer.
 * Labels match in any case; the first card's spelling and tone win.
 * Mirrors "Tags in use" in the Generate prompt.
 */
export function tagsInUse(cards: { tags: CardTag[] }[]): Tag[] {
  const byLabel = new Map<string, Tag>()
  for (const t of cards.flatMap((c) => c.tags)) {
    const key = t.label.toLowerCase()
    if (!byLabel.has(key)) byLabel.set(key, { label: t.label, tone: t.tone ?? undefined })
  }
  return [...byLabel.values()].sort((a, b) => a.label.localeCompare(b.label, undefined, { sensitivity: 'base' }))
}

// ------------------------------------------------------------------- batches

/**
 * The word people see for a group of finished cards. A working name: change
 * it here and the board, the tab and the page follow.
 */
export const BATCH = { one: 'batch', many: 'batches', One: 'Batch', Many: 'Batches' } as const

/** A calendar day, like 9 Oct 2026: when a batch was made. */
export const formatDay = (at: number | Date) =>
  new Date(at).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })

/** A new batch's name until the person picks one: today's date. */
export const defaultBatchName = () => formatDay(new Date())

/** Shown on the board: everything but Done cards that went into a batch (which still count as done). */
export const onBoard = (c: { status: CardStatus; batchId: string | null }) => !(c.status === 'done' && c.batchId)
