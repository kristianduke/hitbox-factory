/**
 * An in-memory stand-in for the Rust backend, for Storybook. It answers the
 * same commands (`mockIPC` routes `invoke` here) over a seeded project with a
 * card in every state, whose runs replay real recorded transcripts.
 *
 * Not a second implementation of the app's rules; just enough behaviour for
 * screens to be explored and play-tested: moves, edits, starting, answering,
 * approving, stopping.
 */
import type {
  AgentReport,
  AskConversation,
  AskTurn,
  Batch,
  Card,
  CardDiff,
  CardReview,
  CardDrafts,
  DocNode,
  DocPage,
  DraftCard,
  UsageRecord,
  CardStatus,
  Checkpoint,
  ErrorPayload,
  FileDiff,
  GithubRepo,
  MainResolution,
  GithubStatus,
  OutputLine,
  ProfileRun,
  ProfileStep,
  Project,
  RemoteInfo,
  RunProfile,
  RunProfileInput,
  RunProfilesFile,
  StepRun,
  UpdateInfo,
  RateLimit,
  Run,
  RunEventRecord,
  Settings,
  StartOutcome,
  ProjectType,
  StatusCounts,
  ThreadEntry,
  TranscriptItem,
} from '../bindings'
import { emit } from '@tauri-apps/api/event'
import { stepProblems } from '../api/profiles'
import budgetJson from '../fixtures/transcripts/budget_exceeded.json'
import completeJson from '../fixtures/transcripts/complete.json'
import needsInputJson from '../fixtures/transcripts/needs_input.json'
import cardDiffJson from '../fixtures/diffs/card.json'
import { whyWaiting } from '../components/agent/waiting'
import { folderHolder, usesFolder, waitingOn, waitingOnCard } from '../domain'

type Args = Record<string, unknown>

const MIN = 60_000

export class MockBackend {
  projects: Project[] = []
  checkpoints: Checkpoint[] = []
  /** `cardCount` is worked out when asked, from the cards. */
  batches: Batch[] = []
  cards: Card[] = []
  runs: Run[] = []
  events = new Map<string, RunEventRecord[]>()
  thread: ThreadEntry[] = []
  rateLimit: RateLimit | null = null
  settings: Settings = { claudePath: '', maxConcurrent: 4, closeToTray: true, soundOnReview: true, soundOnInput: true }
  apiKey: string | null = null
  usage: UsageRecord[] = []
  github: GithubStatus = { installed: true, login: 'hitbox-dev' }
  githubRepos: GithubRepo[] = []
  remotes = new Map<string, RemoteInfo>()
  /** The type the backend would detect in each project's folder; none if absent. */
  projectTypes = new Map<string, ProjectType>()
  /** What the update feed offers; null = up to date. Updates are off unless `updates` is set. */
  update: UpdateInfo | null = null
  updates = false
  /** Uncommitted changes in a project's folder, by project id; none means clean. See `dirtyMain`. */
  mainChanges = new Map<string, CardDiff>()
  /** What was done to clear a project folder, in order: `commit: <message>`, `stash`, `discard`, `ai: <outcome>`. */
  mainActions: string[] = []
  /** Cards whose revert conflicts, and in which files. */
  revertConflicts = new Map<string, string[]>()
  /**
   * How the AI resolution goes: commits everything, stashes everything,
   * commits one file and leaves the rest, or fails.
   */
  aiOutcome: 'commit' | 'stash' | 'partial' | 'error' = 'commit'
  /** How long the AI resolution takes, in ms. */
  aiDelay = 600
  /** AI resolutions cancelled, by request id. */
  cancelledResolutions: string[] = []
  /** AI resolutions in flight, so Cancel can stop one. */
  private resolutions = new Map<string, () => void>()
  /** Every AI review, oldest first; a card shows its latest. */
  reviews: CardReview[] = []
  /** How the AI review goes: some findings, one of them blocking, nothing found, or fails. */
  reviewOutcome: 'findings' | 'blocking' | 'clean' | 'error' = 'findings'
  /** Acceptance item ids the AI review fails; the rest pass. */
  failChecks: string[] = []
  /** How long the AI review takes, in ms. */
  reviewDelay = 600
  /** The project's review instructions each review ran with, in order. */
  reviewedWith: string[] = []
  /** AI reviews in flight, by card id, so Cancel can stop one. */
  private reviewing = new Map<string, () => void>()
  /** Folders that are git repositories; any path containing "nogit" isn't, until initialised. */
  initialised = new Set<string>()
  /** Project ids Open in terminal was asked for. */
  terminals: string[] = []
  /** How long Generate, Profile Maker and Ask take to answer, in ms. */
  draftDelay = 600
  /** How long Start now takes to answer, in ms. */
  startDelay = 0
  /** When set, the Profile Maker fails with this. */
  profileDraftError: string | null = null
  /** Profile drafts cancelled, by request id. */
  cancelledDrafts: string[] = []
  /** Profile drafts in flight, so Cancel can stop one. */
  private profileDrafts = new Map<string, () => void>()
  /** When set, Ask fails with this. */
  askError: string | null = null
  /** Questions cancelled, by request id. */
  cancelledQuestions: string[] = []
  /** The session each Ask question resumed; null for the first of a conversation. */
  askedWithSession: (string | null)[] = []
  /** Whether each Ask question was sent with Edit on. */
  askedWithEdit: boolean[] = []
  /** Saved Ask conversations, any order (listed newest first), and the session each resumes. */
  askConversations: (AskConversation & { sessionId?: string })[] = []
  /** Each saved conversation's turns, oldest first. */
  askTurns = new Map<string, AskTurn[]>()
  /** Questions in flight, so Cancel can stop one. */
  private questions = new Map<string, () => void>()
  /** Each project's docs folder: markdown by path in it. A project without an entry has no docs. */
  docs = new Map<string, Record<string, string>>()
  /** When set, listing docs fails with this. */
  docsError: string | null = null
  runProfiles: RunProfile[] = []
  /** Each project's `.hitbox/run-profiles.json`: its profiles, or why it doesn't load. No entry: no file. */
  profileFiles = new Map<string, RunProfileInput[] | string>()
  /** Projects that keep their run profiles in the repository file. */
  profilesInRepo = new Set<string>()
  profileRuns: ProfileRun[] = []
  profileOutput = new Map<string, OutputLine[]>()
  /** `cardId:profileId` for every setup that has run. */
  setups = new Set<string>()
  /** Cards whose agent hasn't written anything yet: their diff is empty. */
  untouched = new Set<string>()
  /** How many times the card diff has been asked for. */
  diffCalls = 0
  /** Scripted output still to come, per run, so Stop can cancel it. */
  private profileTimers = new Map<string, ReturnType<typeof setTimeout>>()
  /** Runs paused at an approve step: what carries on once it's continued. */
  private profilePaused = new Map<string, () => void>()
  private nextPort = 5173
  private seq = 0

  constructor(seed: (b: MockBackend) => void = seedDemo) {
    seed(this)
  }

  id(prefix: string) {
    return `${prefix}-${++this.seq}`
  }

  /** The `mockIPC` callback. Throws `{ kind, message }` like the real commands. */
  handle = (cmd: string, payload?: unknown): unknown => {
    const args = (payload && typeof payload === 'object' && !Array.isArray(payload) ? payload : {}) as Args
    const fn = (this.commands as Record<string, (a: Args) => unknown>)[cmd]
    if (!fn) {
      // Plugins (dialog, opener, event) and anything not modelled: a harmless no-op.
      return null
    }
    // A copy, as real IPC delivers: handing out our own arrays would let the
    // query cache share state with the backend and miss later changes.
    const result = fn(args)
    // Slow commands answer later, as a promise.
    if (result instanceof Promise) return result.then((r) => (r === undefined ? null : structuredClone(r)))
    return result === undefined ? null : structuredClone(result)
  }

  private fail(message: string, kind: ErrorPayload['kind'] = 'invalid'): never {
    throw { kind, message } satisfies ErrorPayload
  }

  private card(id: unknown) {
    return this.cards.find((c) => c.id === id) ?? this.fail('That card no longer exists.', 'not_found')
  }

  private batch(id: unknown) {
    return this.batches.find((b) => b.id === id) ?? this.fail('That batch no longer exists.', 'not_found')
  }

  private withCount(b: Batch): Batch {
    return { ...b, cardCount: this.cards.filter((c) => c.batchId === b.id).length }
  }

  /** As the store: only Done cards from the batch's own project. */
  private putInBatch(batch: Batch, cardIds: string[]) {
    const cards = cardIds.map((id) => this.card(id))
    for (const c of cards) {
      if (c.projectId !== batch.projectId) this.fail('That card belongs to a different project.')
      if (c.status !== 'done') this.fail(`${c.code} isn't done yet. Only Done cards can be batched.`)
    }
    for (const c of cards) c.batchId = batch.id
  }

  /** Unbatched, after the cards showing in Done. */
  private backToDone(cards: Card[]) {
    for (const c of cards) {
      const done = this.cards.filter((x) => x.projectId === c.projectId && x.status === 'done')
      Object.assign(c, { batchId: null, position: Math.max(-1, ...done.map((x) => x.position)) + 1 })
    }
  }

  /** As the store: other cards in the same project, never in a loop. Repeats collapse. */
  private checkDependencies(card: Card, ids: string[]) {
    const wanted = [...new Set(ids)]
    for (const id of wanted) {
      if (id === card.id) this.fail("A card can't depend on itself.")
      const dep = this.cards.find((c) => c.id === id) ?? this.fail('A card it depends on no longer exists.', 'not_found')
      if (dep.projectId !== card.projectId) this.fail('A card can only depend on cards in the same project.')
      if (waitingOnCard(card.id, this.cards).has(id)) this.fail(`${dep.code} already waits on this card, so that would make a loop.`)
    }
    const number = (id: string) => this.cards.find((c) => c.id === id)!.number
    return wanted.sort((a, b) => number(a) - number(b))
  }

  private setStatus(card: Card, status: CardStatus) {
    const position = this.cards.filter((c) => c.projectId === card.projectId && c.status === status).length
    // Leaving Done leaves its batch.
    Object.assign(card, { status, position, updatedAt: Date.now(), batchId: status === 'done' ? card.batchId : null })
    // As the real runner does: tell the UI, which refetches.
    setTimeout(() => void emit('card-changed', { projectId: card.projectId, cardId: card.id }), 0)
  }

  private commands = {
    list_projects: () => this.projects,
    inspect_repo: ({ path }: Args) => {
      const p = String(path)
      if (!p.trim()) this.fail("That folder doesn't exist.")
      if (/nogit/i.test(p) && !this.initialised.has(p)) throw { kind: 'not_a_repo', message: "That folder isn't inside a git repository." }
      return { path: p, branches: ['main'], currentBranch: 'main', isUnity: /unity|game|fighter/i.test(p) }
    },
    create_project: ({ input }: Args) => {
      const i = input as { name: string; key: string; repoPath: string; baseBranch: string }
      const project: Project = { ...this.projects[0], ...i, id: this.id('project'), brief: '', budgetUsd: null, createdAt: Date.now(), updatedAt: Date.now() }
      this.projects.push(project)
      return project
    },
    init_repo: ({ path }: Args) => {
      this.initialised.add(String(path))
      return { path: String(path), branches: ['main'], currentBranch: 'main', isUnity: false }
    },
    github_status: () => this.github,
    github_login_start: () => {
      if (!this.github.installed) this.fail("The GitHub CLI (gh) isn't installed. Get it from cli.github.com, then try again.")
      // The person enters the code on GitHub a moment later.
      setTimeout(() => {
        this.github = { ...this.github, login: 'hitbox-dev' }
        void emit('github-changed', { error: null })
      }, 1200)
      return { code: 'C0DE-1234', url: 'https://github.com/login/device' }
    },
    github_login_cancel: () => null,
    github_logout: () => {
      this.github = { ...this.github, login: null }
      return null
    },
    github_repos: () => this.githubRepos,
    github_clone: ({ repo, parent }: Args) => {
      const name = String(repo).split('/').pop()!.replace(/\.git$/, '')
      if (!String(parent).trim()) this.fail('Choose an existing folder to clone into.')
      return `${String(parent).replace(/[\\/]+$/, '')}\\${name}`
    },
    project_remote: ({ projectId }: Args) => this.remotes.get(projectId as string) ?? { url: null, github: null, unpushed: null },
    publish_project: ({ projectId, name }: Args) => {
      const remote: RemoteInfo = { url: `https://github.com/${this.github.login}/${name}.git`, github: `${this.github.login}/${name}`, unpushed: 0 }
      this.remotes.set(projectId as string, remote)
      return remote
    },
    push_project: ({ projectId }: Args) => {
      const remote = this.remotes.get(projectId as string) ?? this.fail('This repository has no origin remote to push to.')
      remote.unpushed = 0
      return remote
    },
    app_version: () => ({ version: '0.1.0', updates: this.updates }),
    update_check: () => this.update,
    update_install: () => new Promise(() => {}), // downloads "forever": the app would restart
    get_project: ({ id }: Args) => this.projects.find((p) => p.id === id) ?? this.fail('That project no longer exists.', 'not_found'),
    project_summaries: () =>
      this.projects.map((p) => {
        const counts: StatusCounts = { backlog: 0, queued: 0, running: 0, needsInput: 0, review: 0, done: 0 }
        for (const c of this.cards.filter((c) => c.projectId === p.id)) {
          const key = ({ needs_input: 'needsInput' } as Record<string, keyof StatusCounts>)[c.status] ?? (c.status as keyof StatusCounts)
          counts[key]++
        }
        const lastActivity = Math.max(p.updatedAt, ...this.cards.filter((c) => c.projectId === p.id).map((c) => c.updatedAt))
        return { projectId: p.id, counts, lastActivity, projectType: this.projectTypes.get(p.id) ?? null }
      }),
    open_in_terminal: ({ id }: Args) => {
      this.terminals.push(id as string)
      return null
    },
    update_project: ({ id, patch }: Args) => {
      const p = this.projects.find((x) => x.id === id)!
      const changes = stripUndefined(patch as object)
      // Starring isn't an edit, as in the real store.
      const starOnly = Object.keys(changes).join() === 'favourite'
      Object.assign(p, changes, starOnly ? {} : { updatedAt: Date.now() })
      return p
    },
    delete_project: ({ id }: Args) => {
      // Its cards, checkpoints and runs go with it, as the database cascades.
      this.projects = this.projects.filter((p) => p.id !== id)
      this.cards = this.cards.filter((c) => c.projectId !== id)
      this.checkpoints = this.checkpoints.filter((c) => c.projectId !== id)
      this.batches = this.batches.filter((b) => b.projectId !== id)
      this.runs = this.runs.filter((r) => r.projectId !== id)
      return null
    },
    list_checkpoints: ({ projectId }: Args) =>
      this.checkpoints.filter((c) => c.projectId === projectId).sort((a, b) => a.sortOrder - b.sortOrder),
    delete_checkpoint: ({ id }: Args) => {
      const gone = this.checkpoints.find((c) => c.id === id) ?? this.fail('That checkpoint no longer exists.', 'not_found')
      // The chain closes over the gap; its cards fall back to no checkpoint.
      for (const c of this.checkpoints) if (c.afterCheckpointId === id) c.afterCheckpointId = gone.afterCheckpointId
      for (const c of this.cards) if (c.checkpointId === id) c.checkpointId = null
      this.checkpoints = this.checkpoints.filter((c) => c.id !== id)
      return null
    },
    list_batches: ({ projectId }: Args) =>
      this.batches
        .filter((b) => b.projectId === projectId)
        .sort((a, b) => b.createdAt - a.createdAt)
        .map((b) => this.withCount(b)),
    create_batch: ({ projectId, input }: Args) => {
      const i = input as { name: string; notes?: string | null; cardIds?: string[] }
      if (!i.name.trim()) this.fail("The name can't be empty.")
      const batch: Batch = { id: this.id('batch'), projectId: projectId as string, name: i.name.trim(), notes: i.notes ?? '', cardCount: 0, createdAt: Date.now() }
      this.putInBatch(batch, i.cardIds ?? [])
      this.batches.push(batch)
      return this.withCount(batch)
    },
    update_batch: ({ id, patch }: Args) => {
      const b = this.batch(id)
      const p = patch as { name?: string | null; notes?: string | null }
      if (p.name != null && !p.name.trim()) this.fail("The name can't be empty.")
      if (p.name != null) b.name = p.name.trim()
      if (p.notes != null) b.notes = p.notes
      return this.withCount(b)
    },
    delete_batch: ({ id }: Args) => {
      this.batch(id)
      this.backToDone(this.cards.filter((c) => c.batchId === id).sort((a, b) => a.position - b.position))
      this.batches = this.batches.filter((b) => b.id !== id)
      return null
    },
    add_to_batch: ({ id, cardIds }: Args) => {
      const b = this.batch(id)
      this.putInBatch(b, cardIds as string[])
      return this.withCount(b)
    },
    remove_from_batch: ({ cardIds }: Args) => {
      this.backToDone((cardIds as string[]).map((id) => this.card(id)).filter((c) => c.batchId))
      return null
    },
    list_cards: ({ projectId }: Args) => this.cards.filter((c) => c.projectId === projectId),
    create_card: ({ projectId, input }: Args) => {
      const i = input as Partial<Card> & { title: string; prompt?: string }
      const number = this.cards.filter((c) => c.projectId === projectId).length + 1
      const card = makeCard({ id: this.id('card'), projectId: projectId as string, number, title: i.title, prompt: i.prompt ?? '' })
      Object.assign(card, stripUndefined(i), { status: 'backlog', position: this.cards.filter((c) => c.status === 'backlog').length })
      card.dependsOn = this.checkDependencies(card, i.dependsOn ?? [])
      this.cards.push(card)
      return card
    },
    // Generate: "x and y" (or "x; y") is offered as a split, anything else is one card.
    // A card code in the request ("after FGT-2") is a dependency, and a split chains its cards.
    draft_cards: ({ projectId, request }: Args) => {
      const text = String(request).trim()
      if (!text) this.fail('Describe the card first.')
      const parts = text.split(/\s+and\s+|;\s*/i).map((p) => p.trim()).filter(Boolean)
      const named = this.cards
        .filter((c) => c.projectId === projectId && new RegExp(`\\b${c.code}\\b`, 'i').test(text))
        .map((c) => ({ id: c.id, code: c.code }))
      const { useWorktrees, cardMakerFolder } = this.projects.find((p) => p.id === projectId)!
      const drafts: CardDrafts = {
        card: { ...draftCard(text, useWorktrees, cardMakerFolder), dependsOn: named },
        split:
          parts.length > 1
            ? parts.map((p, i) => ({ ...draftCard(p, useWorktrees, cardMakerFolder), dependsOn: i === 0 ? named : [], dependsOnSplit: i === 0 ? [] : [i - 1] }))
            : [],
        splitReason: parts.length > 1 ? 'Each part can be built and tested on its own.' : null,
      }
      return new Promise((resolve) => setTimeout(() => resolve(drafts), this.draftDelay))
    },
    cancel_card_draft: () => null,
    update_card: ({ id, patch }: Args) => {
      const c = this.card(id)
      const p = patch as Partial<Card>
      const dependsOn = p.dependsOn ? this.checkDependencies(c, p.dependsOn) : c.dependsOn
      if (p.useWorktree !== undefined && p.useWorktree !== c.useWorktree && c.worktreePath)
        this.fail(`${c.code} has started, so where it works is fixed. Discard its changes to change it.`)
      Object.assign(c, stripUndefined(p), { dependsOn, updatedAt: Date.now() })
      return c
    },
    move_card: ({ id, status, index }: Args) => {
      const c = this.card(id)
      const allowed = ['backlog>queued', 'queued>backlog', 'done>backlog', 'needs_input>backlog', 'review>backlog']
      if (c.status !== status && !allowed.includes(`${c.status}>${status}`)) this.fail(`A card can't be moved there by hand.`)
      const column = this.cards
        .filter((x) => x.projectId === c.projectId && x.status === status && x.id !== c.id)
        .sort((a, b) => a.position - b.position)
      column.splice(index as number, 0, c)
      if (status !== 'done') c.batchId = null
      c.status = status as CardStatus
      column.forEach((x, i) => (x.position = i))
      return this.cards.filter((x) => x.projectId === c.projectId)
    },
    move_cards: ({ ids, status }: Args) => {
      let moved = 0
      let skipped = 0
      for (const id of ids as string[]) {
        const c = this.card(id)
        const ok = ['backlog>queued', 'queued>backlog', 'done>backlog', 'needs_input>backlog', 'review>backlog'].includes(
          `${c.status}>${status}`,
        )
        if (c.status === status) continue
        if (!ok) {
          skipped++
          continue
        }
        this.setStatus(c, status as CardStatus)
        moved++
      }
      return { moved, skipped }
    },
    card_diff: ({ cardId }: Args) => {
      const c = this.card(cardId)
      this.diffCalls++
      const real = cardDiffJson as unknown as CardDiff
      if (c.status === 'done') return { ...real, source: 'merged', branch: null, uncommitted: false }
      if (c.branch && !this.untouched.has(c.id)) return { ...real, branch: c.branch }
      return { ...real, source: 'none', files: [], commits: [], additions: 0, deletions: 0, uncommitted: false }
    },
    main_changes: ({ projectId }: Args) => this.mainDiff(projectId as string),
    commit_main_changes: ({ projectId, message }: Args) => {
      if (!String(message).trim()) this.fail('Write a commit message first.')
      return this.clearMain(projectId as string, `commit: ${String(message).trim()}`)
    },
    stash_main_changes: ({ projectId }: Args) => this.clearMain(projectId as string, 'stash'),
    discard_main_changes: ({ projectId }: Args) => this.clearMain(projectId as string, 'discard'),
    resolve_main_changes: ({ projectId, requestId }: Args) => this.resolveMain(projectId as string, requestId as string),
    cancel_main_resolution: ({ requestId }: Args) => {
      this.cancelledResolutions.push(requestId as string)
      this.resolutions.get(requestId as string)?.()
      this.resolutions.delete(requestId as string)
      return null
    },
    review_card: ({ cardId }: Args) => this.review(this.card(cardId), false),
    auto_review_card: async ({ cardId }: Args) => {
      const review = await this.review(this.card(cardId), true)
      if (review.status !== 'done' || review.notMerged) return { review, outcome: 'not_merged' }
      this.commands.approve_card({ cardId })
      return { review, outcome: 'merged' }
    },
    cancel_card_review: ({ cardId }: Args) => {
      this.reviewing.get(cardId as string)?.()
      return null
    },
    card_review: ({ cardId }: Args) => [...this.reviews].reverse().find((r) => r.cardId === cardId) ?? null,
    usage_records: ({ since }: Args) => this.usage.filter((u) => u.startedAt >= (since as number)),
    project_spend: ({ projectId }: Args) => this.usage.filter((u) => u.projectId === projectId).reduce((s, u) => s + u.costUsd, 0),
    api_key_status: () => ({ set: !!this.apiKey, hint: this.apiKey ? `…${this.apiKey.slice(-4)}` : null }),
    set_api_key: ({ key }: Args) => {
      const k = String(key).trim()
      if (!k.startsWith('sk-ant-')) this.fail("That doesn't look like an Anthropic API key (they start with sk-ant-).")
      this.apiKey = k
      return { set: true, hint: `…${k.slice(-4)}` }
    },
    clear_api_key: () => {
      this.apiKey = null
      return null
    },
    list_attention_cards: () =>
      this.cards
        .filter((c) => c.status === 'needs_input' || c.status === 'review')
        .sort((a, b) => b.updatedAt - a.updatedAt)
        .map((card) => ({
          card,
          waiting: card.status === 'needs_input' ? whyWaiting(this.thread.filter((e) => e.cardId === card.id)) : null,
        })),
    delete_card: ({ id }: Args) => {
      this.cards = this.cards.filter((c) => c.id !== id)
      for (const c of this.cards) c.dependsOn = c.dependsOn.filter((d) => d !== id)
      return null
    },
    list_runs: ({ projectId }: Args) =>
      this.runs.filter((r) => !projectId || r.projectId === projectId).sort((a, b) => b.startedAt - a.startedAt),
    list_card_runs: ({ cardId }: Args) => this.runs.filter((r) => r.cardId === cardId).sort((a, b) => b.startedAt - a.startedAt),
    list_run_events: ({ runId }: Args) => this.events.get(runId as string) ?? [],
    list_card_thread: ({ cardId }: Args) => this.thread.filter((e) => e.cardId === cardId),
    get_rate_limit: () => this.rateLimit,
    get_settings: () => this.settings,
    play_sound: () => null,
    update_settings: ({ patch }: Args) => Object.assign(this.settings, stripUndefined(patch as object)),
    locate_claude: () => this.settings.claudePath || 'C:\\Users\\dev\\.local\\bin\\claude.exe',
    start_card: async ({ cardId }: Args): Promise<StartOutcome> => {
      if (this.startDelay) await new Promise((r) => setTimeout(r, this.startDelay))
      const c = this.card(cardId)
      if (!['backlog', 'queued', 'needs_input'].includes(c.status))
        this.fail('Only cards in Backlog, Queued or Needs input can be started.')
      // Cards it depends on aren't done: queued, to start once they are.
      const waits = waitingOn(c, this.cards).map((d) => d.code)
      if (waits.length && c.status !== 'needs_input') {
        this.setStatus(c, 'queued')
        return { kind: 'queued', waitingOn: waits, holder: null }
      }
      // A folder card waits while another card still holds the project folder.
      const project = this.projects.find((p) => p.id === c.projectId)!
      const inFolder = usesFolder(project, c)
      const held = inFolder ? folderHolder(project, this.cards.filter((x) => x.projectId === c.projectId)) : undefined
      const holder = held && held.id !== c.id ? held.code : null
      // The same agent limits as the scheduler: no slot queues the card instead.
      if (!this.hasSlot(c.projectId) || holder) {
        if (c.status === 'needs_input')
          this.fail(
            holder
              ? `${holder} is using the project folder. Approve it, move it to Done or discard its changes first.`
              : 'Agent limit reached. Try again when an agent finishes.',
          )
        this.setStatus(c, 'queued')
        return { kind: 'queued', waitingOn: [], holder }
      }
      // In the project folder the agent works in the folder itself: it must be clean.
      if (inFolder && this.mainChanges.get(c.projectId)?.files.length)
        this.fail('The project folder has uncommitted changes. Commit or stash them, then start the card.', 'main_dirty')
      return { kind: 'started', run: this.startRun(c, c.sessionId ? 'answer' : 'initial') }
    },
    answer_card: ({ cardId, answers }: Args) => {
      const c = this.card(cardId)
      this.addThread(c.id, 'answer', answers as string)
      return this.startRun(c, 'answer')
    },
    request_changes: ({ cardId, issues }: Args) => {
      const c = this.card(cardId)
      this.addThread(c.id, 'review', issues as string)
      return this.startRun(c, 'fix')
    },
    approve_card: ({ cardId }: Args) => {
      const c = this.card(cardId)
      if (c.status !== 'review') this.fail('Only cards in Review can be approved.')
      if (this.mainChanges.get(c.projectId)?.files.length)
        this.fail('The project folder has uncommitted changes on “main”. Commit or stash them, then approve again.', 'main_dirty')
      this.setStatus(c, 'done')
      Object.assign(c, { branch: null, worktreePath: null, sessionId: null, mergedCommit: `m${c.number}0f3a9c2e` })
      this.addThread(c.id, 'system', 'Approved and merged into `main`.')
      return null
    },
    revert_card: ({ cardId }: Args) => {
      const c = this.card(cardId)
      if (c.status !== 'done') this.fail('Only Done cards can be reverted.')
      if (!c.mergedCommit) this.fail(`${c.code} has no merge to revert.`)
      if (this.mainChanges.get(c.projectId)?.files.length)
        this.fail('The project folder has uncommitted changes on “main”. Commit or stash them, then revert again.', 'main_dirty')
      const conflicts = this.revertConflicts.get(c.id)
      if (conflicts)
        this.fail(`Reverting conflicted in ${conflicts.map((f) => `“${f}”`).join(', ')}, so nothing was changed. Undo those edits by hand.`)
      this.setStatus(c, 'backlog')
      c.mergedCommit = null
      this.addThread(c.id, 'system', 'Reverted on `main` in 7d1e0b4. Back to Backlog.')
      return null
    },
    discard_card: ({ cardId }: Args) => {
      const c = this.card(cardId)
      const started = !!(c.branch || c.worktreePath)
      if (c.status === 'done') this.fail("Done cards can't be discarded. Use Revert instead.")
      if (!['needs_input', 'review'].includes(c.status) && !(started && ['backlog', 'queued'].includes(c.status)))
        this.fail(`${c.code} hasn't started, so there's nothing to discard.`)
      const branch = c.branch ?? `factory/${c.code.toLowerCase()}`
      Object.assign(c, { branch: null, worktreePath: null, sessionId: null })
      this.setStatus(c, 'backlog')
      this.addThread(c.id, 'system', `Discarded its changes and deleted \`${branch}\`. Back to Backlog.`)
      return null
    },
    stop_run: ({ runId }: Args) => {
      const r = this.runs.find((x) => x.id === runId) ?? this.fail("That run isn't running.")
      Object.assign(r, { status: 'stopped', endedAt: Date.now(), error: 'Stopped by you.' })
      this.setStatus(this.card(r.cardId), 'needs_input')
      this.addThread(r.cardId, 'system', 'You stopped the agent.')
      return null
    },
    send_run_message: ({ runId, text }: Args) => {
      this.appendEvent(runId as string, { type: 'user_message', text: text as string })
      return null
    },
    list_run_profiles: ({ projectId }: Args) => {
      this.syncProfileFile(projectId as string)
      return this.profilesOf(projectId as string)
    },
    create_run_profile: ({ projectId, input }: Args) => {
      const clean = this.checkProfile(input as RunProfileInput)
      return this.writeThrough(projectId as string, () => {
        const profile = makeProfile({ ...clean, id: this.id('profile'), projectId: projectId as string })
        profile.sortOrder = this.runProfiles.filter((p) => p.projectId === projectId).length
        this.runProfiles.push(profile)
        return profile
      })
    },
    update_run_profile: ({ id, input }: Args) => {
      const p = this.runProfiles.find((x) => x.id === id) ?? this.fail('That run profile no longer exists.', 'not_found')
      const clean = this.checkProfile(input as RunProfileInput)
      return this.writeThrough(p.projectId, () => Object.assign(p, clean, { updatedAt: Date.now() }))
    },
    run_profiles_file: ({ projectId }: Args) => this.profileFileStatus(projectId as string),
    save_run_profiles_file: ({ projectId }: Args) => {
      const id = projectId as string
      const list = this.profilesOf(id).map(portableProfile)
      const twice = list.find((p, i) => list.findIndex((o) => o.name.toLowerCase() === p.name.toLowerCase()) !== i)
      if (twice) this.fail(`Two profiles are named “${twice.name}”. Names must differ to keep profiles in the repository.`)
      this.profileFiles.set(id, list)
      this.profilesInRepo.add(id)
      return this.profileFileStatus(id)
    },
    load_run_profiles_file: ({ projectId }: Args) => {
      const id = projectId as string
      const file = this.profileFiles.get(id) ?? this.fail(`There's no ${PROFILES_FILE} in the project folder.`, 'not_found')
      if (typeof file === 'string') this.fail(file)
      this.applyProfileFile(id, file)
      this.profilesInRepo.add(id)
      return this.profileFileStatus(id)
    },
    unlink_run_profiles_file: ({ projectId }: Args) => {
      this.profilesInRepo.delete(projectId as string)
      return this.profileFileStatus(projectId as string)
    },
    // The Profile Maker: a dev server for the web launcher, named after the hint if there is one.
    draft_run_profile: ({ hint, requestId }: Args) =>
      new Promise<RunProfileInput>((resolve, reject) => {
        const timer = setTimeout(() => {
          this.profileDrafts.delete(requestId as string)
          if (this.profileDraftError) reject({ kind: 'internal', message: this.profileDraftError } satisfies ErrorPayload)
          else resolve(draftProfile(String(hint ?? '')))
        }, this.draftDelay)
        this.profileDrafts.set(requestId as string, () => {
          clearTimeout(timer)
          reject({ kind: 'invalid', message: 'Cancelled.' } satisfies ErrorPayload)
        })
      }),
    cancel_profile_draft: ({ requestId }: Args) => {
      this.cancelledDrafts.push(requestId as string)
      this.profileDrafts.get(requestId as string)?.()
      this.profileDrafts.delete(requestId as string)
      return null
    },
    // Ask: a short answer that names the question and cites a file or two.
    // Saved like the backend saves it: the conversation made by its first
    // question, each turn once it settles.
    ask_project: ({ projectId, conversationId, question, requestId, edit }: Args) => {
      const text = String(question ?? '').trim()
      if (!text) this.fail('Type a question first.')
      const id = conversationId as string
      let conversation = this.askConversations.find((c) => c.id === id)
      if (conversation && conversation.projectId !== projectId)
        this.fail('That conversation belongs to a different project.')
      if (!conversation) {
        const now = Date.now()
        conversation = { id, projectId: projectId as string, title: text.split('\n')[0], createdAt: now, updatedAt: now }
        this.askConversations.push(conversation)
      }
      this.askedWithSession.push(conversation.sessionId ?? null)
      this.askedWithEdit.push(edit === true)
      const askedAt = Date.now()
      const save = (answer: string | null, error: string | null) => {
        const c = this.askConversations.find((c) => c.id === id)
        if (!c) return null
        const turn: AskTurn = { id: requestId as string, question: text, answer, error, askedAt }
        this.askTurns.set(id, [...(this.askTurns.get(id) ?? []), turn])
        c.updatedAt = Date.now()
        if (answer !== null) c.sessionId ??= `session-${id}`
        return turn
      }
      return new Promise<AskTurn>((resolve, reject) => {
        const timer = setTimeout(() => {
          this.questions.delete(requestId as string)
          if (this.askError) {
            save(null, this.askError)
            reject({ kind: 'internal', message: this.askError } satisfies ErrorPayload)
          } else {
            const answer = answerQuestion(text)
            resolve(save(answer, null) ?? { id: requestId as string, question: text, answer, error: null, askedAt })
          }
        }, this.draftDelay)
        this.questions.set(requestId as string, () => {
          clearTimeout(timer)
          save(null, null)
          reject({ kind: 'invalid', message: 'Cancelled.' } satisfies ErrorPayload)
        })
      })
    },
    list_ask_conversations: ({ projectId }: Args): AskConversation[] =>
      this.askConversations
        .filter((c) => c.projectId === projectId)
        .sort((a, b) => b.updatedAt - a.updatedAt)
        .map(({ sessionId: _, ...c }) => c),
    list_ask_turns: ({ conversationId }: Args) => this.askTurns.get(conversationId as string) ?? [],
    delete_ask_conversation: ({ id }: Args) => {
      if (!this.askConversations.some((c) => c.id === id)) this.fail('That conversation no longer exists.', 'not_found')
      this.askConversations = this.askConversations.filter((c) => c.id !== id)
      this.askTurns.delete(id as string)
      return null
    },
    list_docs: ({ projectId }: Args) => {
      if (this.docsError) this.fail(this.docsError, 'internal')
      return docTree(this.docs.get(projectId as string) ?? {})
    },
    read_doc: ({ projectId, path }: Args): DocPage => {
      const p = String(path ?? '')
      if (!p || p.split('/').some((part) => part === '..' || part === '.' || part === '') || /^[a-z]:/i.test(p))
        this.fail('That page is outside the docs folder.')
      const markdown = this.docs.get(projectId as string)?.[p]
      if (markdown === undefined) this.fail(`${p} isn't in the docs folder.`, 'not_found')
      return { path: p, title: docTitle(markdown, p), markdown }
    },
    cancel_question: ({ requestId }: Args) => {
      this.cancelledQuestions.push(requestId as string)
      this.questions.get(requestId as string)?.()
      this.questions.delete(requestId as string)
      return null
    },
    delete_run_profile: ({ id }: Args) => {
      for (const r of this.profileRuns.filter((r) => r.profileId === id && r.endedAt === null)) this.endProfileRun(r, 'stopped')
      const profile = this.runProfiles.find((p) => p.id === id)
      if (!profile) return null
      return this.writeThrough(profile.projectId, () => {
        this.runProfiles = this.runProfiles.filter((p) => p.id !== id)
        return null
      })
    },
    start_profile_run: ({ cardId, profileId, rerunSetup }: Args) =>
      this.startProfileRun(this.card(cardId), profileId as string, rerunSetup as boolean),
    start_project_profile_run: ({ projectId, profileId, rerunSetup }: Args) =>
      this.startProfileRun(
        this.projects.find((p) => p.id === projectId) ?? this.fail('That project no longer exists.', 'not_found'),
        profileId as string,
        rerunSetup as boolean,
      ),
    stop_profile_run: ({ runId }: Args) => {
      const r = this.profileRuns.find((x) => x.id === runId) ?? this.fail("That run isn't running.")
      if (r.endedAt === null) this.endProfileRun(r, 'stopped')
      return null
    },
    answer_profile_step: ({ runId, proceed, edited }: Args) => {
      const r = this.profileRuns.find((x) => x.id === runId) ?? this.fail('That run is gone.', 'not_found')
      const resume = this.profilePaused.get(r.id) ?? this.fail("That run isn't waiting for approval.")
      const i = r.steps.findIndex((s) => s.status === 'awaiting_approval')
      if (proceed && r.steps[i].step.kind === 'choice') this.fail('Pick one of the options.')
      this.profilePaused.delete(r.id)
      if (proceed) {
        r.steps[i].status = 'done'
        r.status = 'running'
        this.profileLine(r, 'system', 'Continued.', i)
        const before = r.steps[i - 1]
        if (typeof edited === 'string' && before?.result != null) {
          before.result = edited
          this.profileLine(r, 'system', `Edited the result of ${before.step.name}.`, i)
        }
        this.emitRun(r)
        resume()
      } else {
        r.steps[i].status = 'cancelled'
        this.profileLine(r, 'system', 'Cancelled.', i)
        this.endProfileRun(r, 'cancelled')
      }
      return null
    },
    choose_profile_step: ({ runId, option }: Args) => {
      const r = this.profileRuns.find((x) => x.id === runId) ?? this.fail('That run is gone.', 'not_found')
      const i = r.steps.findIndex((s) => s.status === 'awaiting_approval')
      const step = r.steps[i]?.step
      const resume = this.profilePaused.get(r.id)
      if (step?.kind !== 'choice' || !resume) this.fail("That run isn't waiting for a choice.")
      if (!step.options.includes(option as string)) this.fail(`“${option}” isn't one of the options.`)
      this.profilePaused.delete(r.id)
      Object.assign(r.steps[i], { status: 'done', result: option })
      r.status = 'running'
      this.profileLine(r, 'system', `${step.name}: picked ${option}.`, i)
      this.emitRun(r)
      resume!()
      return null
    },
    list_profile_runs: ({ cardId }: Args) =>
      this.profileRuns.filter((r) => !cardId || r.cardId === cardId).sort((a, b) => b.startedAt - a.startedAt),
    list_project_profile_runs: ({ projectId }: Args) =>
      this.profileRuns
        .filter((r) => r.cardId === null && r.projectId === projectId)
        .sort((a, b) => b.startedAt - a.startedAt),
    profile_run_output: ({ runId }: Args) => this.profileOutput.get(runId as string) ?? [],
    card_profile_setups: ({ cardId }: Args) =>
      [...this.setups].filter((k) => k.startsWith(`${cardId}:`)).map((k) => k.slice(String(cardId).length + 1)),
  }

  private profilesOf(projectId: string) {
    return this.runProfiles.filter((p) => p.projectId === projectId).sort((a, b) => a.sortOrder - b.sortOrder)
  }

  /** The repository file, as `run_profiles_file` reports it. */
  private profileFileStatus(projectId: string): RunProfilesFile {
    this.syncProfileFile(projectId)
    const file = this.profileFiles.get(projectId)
    const loads = Array.isArray(file) ? file : null
    return {
      path: PROFILES_FILE,
      inRepo: this.profilesInRepo.has(projectId),
      exists: file !== undefined,
      count: loads?.length ?? null,
      error: typeof file === 'string' ? file : null,
      inSync: !!loads && JSON.stringify(loads) === JSON.stringify(this.profilesOf(projectId).map(portableProfile)),
    }
  }

  /** Kept in the repository and loading: the profiles become the file's. */
  private syncProfileFile(projectId: string) {
    const file = this.profileFiles.get(projectId)
    if (this.profilesInRepo.has(projectId) && Array.isArray(file)) this.applyProfileFile(projectId, file)
  }

  /** The project's profiles become `file`'s, matched by name. */
  private applyProfileFile(projectId: string, file: RunProfileInput[]) {
    const rows = this.profilesOf(projectId)
    const kept: RunProfile[] = file.map((want, i) => {
      const at = rows.findIndex((r) => r.name.toLowerCase() === want.name.toLowerCase())
      const row = at < 0 ? makeProfile({ id: this.id('profile'), projectId, name: want.name }) : rows.splice(at, 1)[0]
      return Object.assign(row, want, { sortOrder: i })
    })
    for (const gone of rows) {
      for (const r of this.profileRuns.filter((r) => r.profileId === gone.id && r.endedAt === null)) this.endProfileRun(r, 'stopped')
    }
    this.runProfiles = [...this.runProfiles.filter((p) => p.projectId !== projectId), ...kept]
  }

  /** An edit, written to the repository file too when the project keeps its profiles there. */
  private writeThrough<T>(projectId: string, edit: () => T): T {
    if (!this.profilesInRepo.has(projectId)) return edit()
    const file = this.profileFiles.get(projectId)
    if (typeof file === 'string') this.fail(`${file} Fix the file, then try again.`)
    this.syncProfileFile(projectId)
    const out = edit()
    this.profileFiles.set(projectId, this.profilesOf(projectId).map(portableProfile))
    return out
  }

  private checkProfile(i: RunProfileInput) {
    if (!i.name.trim()) this.fail("The name can't be empty.")
    if (!i.steps.length) this.fail('A profile needs at least one step.')
    stepProblems(i.steps).forEach((p, n) => {
      const name = i.steps[n].name.trim()
      if (p.name === 'Another step has this name.') this.fail(`Two steps are named “${name}”.`)
      if (p.name) this.fail(`“${name}” isn't a valid step name. Use letters, digits, - and _, starting with a letter.`)
      if (p.command) this.fail(`Step ${n + 1} needs a command.`)
      if (p.prompt) this.fail(`Step ${n + 1} needs a prompt.`)
      if (p.budget) this.fail(`Step ${n + 1}'s budget must be more than $0.`)
      if (p.options === 'Needs at least two options.') this.fail(`Step ${n + 1} needs at least two options.`)
      if (p.options) this.fail(`Step ${n + 1} has ${p.options.replace(' is there twice.', ' twice.')}`)
    })
    return {
      name: i.name.trim(),
      steps: i.steps.map(
        (s): ProfileStep =>
          s.kind === 'command'
            ? { ...s, name: s.name.trim(), command: s.command.trim() }
            : s.kind === 'claude'
              ? { ...s, name: s.name.trim(), prompt: s.prompt.trim(), model: s.model.toLowerCase() }
              : s.kind === 'choice'
                ? { ...s, name: s.name.trim(), options: s.options.map((o) => o.trim()).filter(Boolean) }
                : { ...s, name: s.name.trim() },
      ),
      workingDir: (i.workingDir ?? '').trim(),
      env: (i.env ?? []).filter((v) => v.key.trim()),
      url: i.url?.trim() || null,
      setupCommand: i.setupCommand?.trim() || null,
      copyFiles: i.copyFiles ?? [],
    }
  }

  /**
   * A profile run, in a card's worktree or (given the project) its own
   * folder: setup on a folder's first run, then its steps in order. Steps
   * before the last build something and finish; an approve step pauses until
   * `answer_profile_step`; the last is a dev server that comes up a moment
   * later (with a URL), or something that runs and exits. Output arrives as
   * `profile-output` events, the way the real runner streams it. The main
   * folder copies no files: they're already there.
   */
  startProfileRun(where: Card | Project, profileId: string, rerunSetup = false): ProfileRun {
    const profile = this.runProfiles.find((p) => p.id === profileId) ?? this.fail('That run profile no longer exists.', 'not_found')
    const card = 'repoPath' in where ? null : where
    const projectId = card ? card.projectId : where.id
    const cardId = card?.id ?? null
    if (card && !card.worktreePath) this.fail(`${card.code} has no worktree yet. Start an agent on it first.`)
    if (this.profileRuns.some((r) => r.cardId === cardId && r.profileId === profileId && r.endedAt === null)) {
      this.fail(card ? `${profile.name} is already running on ${card.code}.` : `${profile.name} is already running.`)
    }
    this.profileRuns = this.profileRuns.filter((r) => !(r.cardId === cardId && r.profileId === profileId))
    const port = ++this.nextPort
    const fill = (s: string) => s.replace(/\$\{?PORT\}?/g, String(port))
    const setupKey = card ? `${card.id}:${profileId}` : `main:${projectId}:${profileId}`
    const setup = rerunSetup || !this.setups.has(setupKey)
    const run: ProfileRun = {
      // Unique across backends: a story's runs can outlive it, still emitting.
      id: `prun-${++profileRunSerial}`,
      profileId,
      profileName: profile.name,
      projectId,
      cardId,
      cardCode: card?.code ?? null,
      port,
      url: profile.url ? fill(profile.url) : null,
      ready: false,
      status: setup && profile.setupCommand ? 'setting_up' : 'running',
      steps: profile.steps.map((step) => ({ step: structuredClone(step), status: 'waiting', exitCode: null, result: null, costUsd: null })),
      exitCode: null,
      error: null,
      startedAt: Date.now(),
      endedAt: null,
    }
    this.profileRuns.push(run)
    this.profileOutput.set(run.id, [])
    this.emitRun(run)

    // Each entry runs a beat after the one before; 'pause' waits for an answer.
    const script: (() => void | 'pause')[] = []
    // A function for text that uses an earlier step's result, filled in when it's said.
    const say = (text: string | (() => string), stream: OutputLine['stream'] = 'stdout', step: number | null = null) =>
      script.push(() => this.profileLine(run, stream, typeof text === 'string' ? text : text(), step))
    // `{{name}}` is an earlier step's result; `{{name.file}}` stands for a file holding it.
    const refs = (s: string) =>
      s.replace(/\{\{\s*([A-Za-z][\w-]*)(\.file)?\s*\}\}/g, (all, name: string, file?: string) => {
        const at = run.steps.find((r) => r.step.name.toLowerCase() === name.toLowerCase())
        if (at?.result == null) return all
        return file ? `results/${run.id}/${at.step.name}.txt` : at.result
      })
    const moved = (i: number, status: StepRun['status'], exitCode: number | null = null) =>
      script.push(() => {
        Object.assign(run.steps[i], { status, exitCode })
        // A command's result is what it printed.
        if (status === 'done' && run.steps[i].step.kind === 'command') {
          const printed = (this.profileOutput.get(run.id) ?? []).filter((l) => l.step === i && l.stream === 'stdout')
          run.steps[i].result = printed.map((l) => l.text).join('\n')
        }
        if (status === 'running') run.status = 'running'
        if (exitCode !== null) run.exitCode = exitCode
        this.emitRun(run)
      })
    if (setup) {
      if (card) for (const f of profile.copyFiles) say(`Copied ${f} from the main folder.`, 'system')
      if (profile.setupCommand) {
        say(`Setup: ${profile.setupCommand}`, 'system')
        say('npm warn deprecated inflight@1.0.6: This module is not supported', 'stderr')
        say('added 312 packages, and audited 313 packages in 4s')
      }
      script.push(() => {
        this.setups.add(setupKey)
        Object.assign(run, { status: 'running' })
        this.emitRun(run)
      })
    }
    const several = profile.steps.length > 1
    profile.steps.forEach((step, i) => {
      const last = i === profile.steps.length - 1
      if (step.kind === 'approve') {
        script.push(() => {
          run.steps[i].status = 'awaiting_approval'
          run.status = 'awaiting_approval'
          this.emitRun(run)
          this.profileLine(run, 'system', `${step.name}: waiting for Continue or Cancel.`, i)
          return 'pause'
        })
        if (last) script.push(() => this.endProfileRun(run, 'exited'))
        return
      }
      if (step.kind === 'choice') {
        script.push(() => {
          run.steps[i].status = 'awaiting_approval'
          run.status = 'awaiting_approval'
          this.emitRun(run)
          this.profileLine(run, 'system', `${step.name}: waiting for ${step.options.join(', ')} or Cancel.`, i)
          return 'pause'
        })
        if (last) script.push(() => this.endProfileRun(run, 'exited'))
        return
      }
      if (step.kind === 'claude') {
        // Claude reads a little, then answers; the answer is the result.
        moved(i, 'running')
        const model = step.model.charAt(0).toUpperCase() + step.model.slice(1)
        say(`${step.name}: asking Claude (${model}, ${step.allowEdits ? 'may edit files' : 'reading only'})`, 'system', i)
        say('Bash: git log --oneline', 'system', i)
        say('Read CHANGELOG.md', 'system', i)
        const answer = claudeAnswer(step.prompt)
        for (const line of answer.split('\n')) say(line, 'stdout', i)
        say('Cost $0.04.', 'system', i)
        script.push(() => {
          Object.assign(run.steps[i], { status: 'done', result: answer, costUsd: 0.0412 })
          this.emitRun(run)
        })
        if (last) script.push(() => this.endProfileRun(run, 'exited'))
        return
      }
      moved(i, 'running')
      say(() => `${several ? `${step.name}: ` : ''}${refs(fill(step.command))}  (port ${port})`, 'system', i)
      if (!last) {
        // A build: prints a little and succeeds.
        say(() => `> ${refs(fill(step.command))}`, 'stdout', i)
        say(`${step.name} finished in 1.2s`, 'stdout', i)
        moved(i, 'done', 0)
      } else if (run.url) {
        // A dev server: comes up, then runs until stopped.
        say('> fighter-web@0.1.0 dev', 'stdout', i)
        say(`> vite --port ${port}`, 'stdout', i)
        say('VITE v6.2.0  ready in 312 ms', 'stdout', i)
        say(`➜  Local:   http://localhost:${port}/`, 'stdout', i)
        script.push(() => {
          Object.assign(run, { ready: true })
          this.emitRun(run)
        })
      } else {
        // Anything else: does its thing and exits. A version bump, a release, or tests.
        if (/^npm version/.test(step.command)) {
          say(() => `Bumped to the next ${refs(step.command).replace('npm version ', '')} version.`, 'stdout', i)
        } else if (/release/.test(step.command)) {
          say('Bumped 0.2.0 to 0.2.1, with 3 lines of notes.', 'stdout', i)
          say('Tagged v0.2.1.', 'stdout', i)
        } else {
          say('Starting test execution, please wait...', 'stdout', i)
          say('Passed!  - Failed: 0, Passed: 24, Skipped: 0, Total: 24', 'stdout', i)
        }
        moved(i, 'done', 0)
        script.push(() => this.endProfileRun(run, 'exited'))
      }
    })
    const play = (from: number) => {
      if (from >= script.length) return
      this.profileTimers.set(
        run.id,
        setTimeout(() => {
          if (script[from]() === 'pause') this.profilePaused.set(run.id, () => play(from + 1))
          else play(from + 1)
        }, 150),
      )
    }
    play(0)
    return run
  }

  private endProfileRun(run: ProfileRun, status: ProfileRun['status']) {
    clearTimeout(this.profileTimers.get(run.id))
    this.profileTimers.delete(run.id)
    this.profilePaused.delete(run.id)
    // The app's last word goes with the step under way, or the last one reached.
    const current = run.steps.findIndex((s) => s.status === 'running' || s.status === 'awaiting_approval')
    const reached = run.steps.map((s) => s.status !== 'waiting').lastIndexOf(true)
    const at = current >= 0 ? current : reached >= 0 ? reached : null
    if (status !== 'cancelled') this.profileLine(run, 'system', status === 'stopped' ? 'Stopped.' : 'Exited with code 0.', at)
    for (const s of run.steps) {
      if (s.status === 'waiting') s.status = 'skipped'
      else if (s.status === 'running' || s.status === 'awaiting_approval') s.status = 'stopped'
    }
    Object.assign(run, { status, ready: false, endedAt: Date.now(), exitCode: status === 'exited' ? 0 : run.exitCode })
    this.emitRun(run)
  }

  profileLine(run: ProfileRun, stream: OutputLine['stream'], text: string, step: number | null = null) {
    const list = this.profileOutput.get(run.id) ?? []
    const line: OutputLine = { seq: list.length, stream, text, step }
    list.push(line)
    this.profileOutput.set(run.id, list)
    const payload = { runId: run.id, cardId: run.cardId, line: structuredClone(line) }
    // Deferred, as in setStatus: a run started while seeding has no IPC yet.
    setTimeout(() => void emit('profile-output', payload), 0)
  }

  private emitRun(run: ProfileRun) {
    const payload = structuredClone(run)
    setTimeout(() => void emit('profile-run-changed', payload), 0)
  }

  private mainDiff(projectId: string): CardDiff {
    const project = this.projects.find((p) => p.id === projectId) ?? this.fail('That project no longer exists.', 'not_found')
    return (
      this.mainChanges.get(projectId) ?? {
        source: 'main',
        base: project.baseBranch,
        branch: null,
        commits: [],
        files: [],
        additions: 0,
        deletions: 0,
        uncommitted: false,
      }
    )
  }

  private clearMain(projectId: string, action: string) {
    this.mainDiff(projectId)
    this.mainChanges.delete(projectId)
    this.mainActions.push(action)
    return this.mainDiff(projectId)
  }

  /** The AI resolution: a few steps as events, then the outcome `aiOutcome` says, after `aiDelay`. */
  private resolveMain(projectId: string, requestId: string) {
    const before = this.mainDiff(projectId)
    const outcome = this.aiOutcome
    const steps =
      outcome === 'stash'
        ? ['Bash: git diff', 'Bash: git stash push -m "Hitbox Factory: tuning, half done"']
        : ['Bash: git diff', 'Bash: git add -u', 'Bash: git commit -m "Tune player speed"']
    return new Promise<MainResolution>((resolve, reject) => {
      const timers = steps.map((step, i) =>
        setTimeout(() => void emit('main-resolution-step', { requestId, step }), (i + 1) * 50),
      )
      timers.push(
        setTimeout(() => {
          this.resolutions.delete(requestId)
          if (outcome === 'error') {
            return reject({ kind: 'internal', message: 'The agent didn’t resolve the changes: Claude Code exited with code 1.' } satisfies ErrorPayload)
          }
          const commit = { sha: '4f2a9c1e8b7d6a5f4e3d2c1b0a9f8e7d6c5b4a39', subject: 'Tune player speed', author: 'You', at: Date.now() }
          if (outcome === 'partial') {
            const files = before.files.slice(1)
            this.mainChanges.set(projectId, { ...before, files })
          } else {
            this.mainChanges.delete(projectId)
          }
          this.mainActions.push(`ai: ${outcome}`)
          resolve({
            summary: {
              commit: 'Committed the speed tweaks as `Tune player speed`.',
              stash: 'Stashed the changes: they look half finished.',
              partial: `Committed ${before.files[0]?.path}. The rest wouldn’t commit, so I left them.`,
            }[outcome],
            commits: outcome === 'stash' ? [] : [commit],
            stashed: outcome === 'stash',
            left: this.mainDiff(projectId),
          })
        }, Math.max(this.aiDelay, (steps.length + 1) * 50)),
      )
      this.resolutions.set(requestId, () => {
        timers.forEach(clearTimeout)
        reject({ kind: 'invalid', message: 'Cancelled.' } satisfies ErrorPayload)
      })
    })
  }

  /**
   * The AI review: running at once, then the outcome `reviewOutcome` says,
   * after `reviewDelay`, with every acceptance item passed but `failChecks`.
   * An Auto-review (`auto`) ticks the ones that passed and says why it won't merge.
   */
  private review(card: Card, auto: boolean) {
    if (card.status !== 'review') this.fail('Only a card in Review can be reviewed.')
    if (this.reviewing.has(card.id)) this.fail('A review is already running on this card.')
    const project = this.projects.find((p) => p.id === card.projectId)!
    this.reviewedWith.push(project.reviewInstructions)
    const review: CardReview = {
      id: this.id('review'),
      cardId: card.id,
      status: 'running',
      summary: '',
      findings: [],
      checks: [],
      auto,
      notMerged: null,
      model: 'sonnet',
      usage: null,
      error: null,
      startedAt: Date.now(),
      endedAt: null,
    }
    this.reviews.push(review)
    const outcome = this.reviewOutcome
    return new Promise<CardReview>((resolve) => {
      const end = (patch: Partial<CardReview>) => {
        this.reviewing.delete(card.id)
        Object.assign(review, { endedAt: Date.now() }, patch)
        if (review.status === 'done') {
          review.checks = card.acceptance
            .filter((a) => a.text.trim())
            .map((a) => {
              const passed = !this.failChecks.includes(a.id)
              return { itemId: a.id, text: a.text, passed, reason: passed ? 'The changes do this.' : 'Not in the changes.' }
            })
          if (auto) for (const a of card.acceptance) a.done ||= review.checks.some((c) => c.passed && c.itemId === a.id)
        }
        if (auto) review.notMerged = notMerged(review)
        if (review.usage) {
          this.usage.push({
            runId: review.id,
            projectId: card.projectId,
            cardId: card.id,
            cardCode: `${project.key}-${card.number}`,
            cardTitle: card.title,
            model: review.model,
            status: review.status === 'done' ? 'complete' : 'failed',
            startedAt: review.startedAt,
            costUsd: review.usage.costUsd,
            inputTokens: review.usage.inputTokens,
            outputTokens: review.usage.outputTokens,
          })
        }
        resolve(review)
      }
      const usage = { costUsd: 0.08, inputTokens: 24_000, outputTokens: 900, cacheReadTokens: 0, cacheWriteTokens: 0, numTurns: 6, durationMs: 40_000 }
      const timer = setTimeout(
        () =>
          end(
            outcome === 'error'
              ? { status: 'failed', error: 'The review didn’t finish: Claude Code exited with code 1.' }
              : outcome === 'clean'
                ? { status: 'done', summary: 'Nothing found: the changes look clean.', usage }
                : outcome === 'blocking'
                  ? { status: 'done', summary: 'A crash to fix.', findings: [blockingFinding, ...reviewFindings], usage }
                  : { status: 'done', summary: 'Two problems worth fixing.', findings: reviewFindings, usage },
          ),
        this.reviewDelay,
      )
      this.reviewing.set(card.id, () => {
        clearTimeout(timer)
        end({ status: 'cancelled' })
      })
    })
  }

  /** Whether one more agent may start in a project, within its limit and the app's. */
  hasSlot(projectId: string) {
    const running = this.runs.filter((r) => r.status === 'running')
    const project = this.projects.find((p) => p.id === projectId)!
    return (
      running.length < this.settings.maxConcurrent &&
      // Folder cards count too; that one of them runs at a time is the folder holder's rule.
      running.filter((r) => r.projectId === projectId).length < project.maxConcurrent
    )
  }

  /** A new run on a card: Running, with the prompt as its first step. */
  startRun(card: Card, kind: Run['kind']): Run {
    const run = makeRun({ id: this.id('run'), card, kind, status: 'running', startedAt: Date.now() })
    this.runs.push(run)
    this.setStatus(card, 'running')
    card.sessionId ??= this.id('session')
    // A new card takes its place: a folder card holds the project folder until it lets go.
    // (A worktree card gets no branch here, so it shows no changes until it makes some.)
    const project = this.projects.find((p) => p.id === card.projectId)
    if (project && !card.worktreePath) {
      if (usesFolder(project, card)) {
        card.branch ??= `factory/${card.code.toLowerCase()}-${card.id}`
        card.worktreePath = project.repoPath
      } else {
        card.worktreePath = `C:\\worktrees\\${card.code.toLowerCase()}`
      }
    }
    this.appendEvent(run.id, { type: 'user_message', text: `# Card ${card.code}: ${card.title}\n\n${card.prompt}` })
    return run
  }

  /**
   * A run finishes its card: Complete, the card in Review. With Auto-review
   * on for the project, it's Auto-reviewed at once, as the real runner does;
   * what stops it is saved on the review, or in the thread if it never ran.
   */
  finishRun(runId: string) {
    const run = this.runs.find((r) => r.id === runId)!
    const card = this.card(run.cardId)
    Object.assign(run, { status: 'complete', endedAt: Date.now() })
    this.setStatus(card, 'review')
    if (!this.projects.find((p) => p.id === card.projectId)!.autoReview) return
    void this.commands.auto_review_card({ cardId: card.id }).catch((e: ErrorPayload) => {
      const latest = this.commands.card_review({ cardId: card.id })
      if (latest?.auto && latest.status === 'done' && !latest.notMerged) latest.notMerged = `Not merged. ${e.message}`
      else this.addThread(card.id, 'system', `Auto-review didn't run. ${e.message}`)
      setTimeout(() => void emit('card-changed', { projectId: card.projectId, cardId: card.id }), 0)
    })
  }

  appendEvent(runId: string, item: TranscriptItem) {
    const list = this.events.get(runId) ?? []
    const record: RunEventRecord = { runId, seq: list.length, at: Date.now(), item }
    list.push(record)
    this.events.set(runId, list)
    return record
  }

  addThread(cardId: string, kind: ThreadEntry['kind'], body: string, report: AgentReport | null = null, ago = 0) {
    const entry: ThreadEntry = { id: this.id('thread'), cardId, runId: null, kind, body, report, createdAt: Date.now() - ago * MIN }
    this.thread.push(entry)
    return entry
  }
}

function draftCard(request: string, useWorktrees: boolean, allowFolder: boolean): DraftCard {
  // Copy changes get Haiku and wider work gets Opus, as the real Generate might pick.
  const model = /\b(rename|label|copy|wording|typo)\b/i.test(request) ? 'haiku' : /system|settings|save/i.test(request) ? 'opus' : 'sonnet'
  // Work to try by hand goes in the project folder, the rest in a worktree: kept only when it differs from the default.
  const worktree = !/\b(feel|feels|play ?test|by hand|juice)\b/i.test(request)
  const title = request.charAt(0).toUpperCase() + request.slice(1).replace(/[.\s]+$/, '')
  return {
    title: title.length > 60 ? `${title.slice(0, 57)}…` : title,
    kind: 'feature',
    priority: 'normal',
    model,
    useWorktree: !allowFolder || worktree === useWorktrees ? null : worktree,
    prompt: `${title}.\n\nFollow the existing input and UI conventions in Assets/Scripts.`,
    details: '',
    acceptance: ['Works in Play mode', 'No new console errors'],
    tags: [],
    dependsOn: [],
    dependsOnSplit: [],
  }
}

function answerQuestion(question: string): string {
  return [
    `You asked: *${question}*`,
    '',
    'Each card gets its own worktree, made when its agent starts:',
    '',
    '1. `startRun` checks out the card branch in a fresh folder (`Assets/Scripts/Runner.cs:42`).',
    '2. The folder is named after the card code, so a rerun reuses it (`Assets/Scripts/Worktrees.cs:17`).',
    '',
    'Nothing here changes the main checkout.',
  ].join('\n')
}

/** A page's first `# heading`, else its file name, as the backend titles it. */
function docTitle(markdown: string, path: string): string {
  const heading = markdown.split('\n').find((l) => l.startsWith('# '))
  return heading ? heading.slice(2).trim() : path.split('/').pop()!.replace(/\.md$/i, '').replace(/[-_]/g, ' ')
}

/** Pages by path, as the backend's tree: folders hold pages, README first, then by file name. */
function docTree(pages: Record<string, string>): DocNode[] {
  const root: DocNode[] = []
  for (const [path, markdown] of Object.entries(pages)) {
    const parts = path.split('/')
    let level = root
    for (let i = 0; i < parts.length - 1; i++) {
      const folderPath = parts.slice(0, i + 1).join('/')
      let folder = level.find((n) => n.path === folderPath)
      if (!folder) {
        folder = { path: folderPath, title: parts[i], isFolder: true, children: [] }
        level.push(folder)
      }
      level = folder.children
    }
    level.push({ path, title: docTitle(markdown, path), isFolder: false, children: [] })
  }
  const name = (n: DocNode) => n.path.split('/').pop()!.toLowerCase()
  const rank = (n: DocNode) => (!n.isFolder && /^(readme|index)\.md$/.test(name(n)) ? 0 : 1)
  const sort = (nodes: DocNode[]) => {
    nodes.sort((a, b) => rank(a) - rank(b) || name(a).localeCompare(name(b)))
    for (const n of nodes) sort(n.children)
  }
  sort(root)
  return root
}

/** Profile run ids, counted across every backend. */
let profileRunSerial = 0

/** What the mock Claude says to a Claude step's prompt: release notes, or a line of something. */
function claudeAnswer(prompt: string): string {
  if (/release notes/i.test(prompt)) {
    return ['Rematch button on the results screen.', 'The round timer no longer pauses after a KO.', 'Faster loading on the stage select.'].join(
      '\n',
    )
  }
  return 'Done: nothing stood out.'
}

function draftProfile(hint: string): RunProfileInput {
  const name = hint.trim().replace(/^the\s+/i, '')
  return {
    name: name ? name.charAt(0).toUpperCase() + name.slice(1) : 'Dev server',
    steps: [{ kind: 'command', name: 'run', command: 'npm run dev -- --port $PORT' }],
    workingDir: 'web',
    env: [{ key: 'BROWSER', value: 'none' }],
    url: 'http://localhost:$PORT',
    setupCommand: 'npm ci',
    copyFiles: ['web/.env.local'],
  }
}

function stripUndefined<T extends object>(o: T): Partial<T> {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as Partial<T>
}

// --------------------------------------------------------------- the demo

const complete = completeJson as TranscriptItem[]
const needsInput = needsInputJson as TranscriptItem[]
const budget = budgetJson as TranscriptItem[]

export function makeCard(c: Partial<Card> & Pick<Card, 'id' | 'projectId' | 'number' | 'title'>): Card {
  return {
    code: `FGT-${c.number}`,
    kind: 'feature',
    priority: 'normal',
    prompt: '',
    details: '',
    acceptance: [],
    tags: [],
    checkpointId: null,
    dependsOn: [],
    batchId: null,
    model: null,
    effort: null,
    useWorktree: null,
    budgetUsd: null,
    status: 'backlog',
    position: 0,
    branch: null,
    worktreePath: null,
    sessionId: null,
    mergedCommit: null,
    attachments: [],
    createdAt: Date.now() - 3 * 86_400_000,
    updatedAt: Date.now() - 60 * MIN,
    ...c,
  }
}

/** Where a project keeps its run profiles in its repository. */
const PROFILES_FILE = '.hitbox/run-profiles.json'

/** A profile's portable fields, as the repository file holds them. */
function portableProfile(p: RunProfile): RunProfileInput {
  return {
    name: p.name,
    steps: p.steps,
    workingDir: p.workingDir,
    env: p.env,
    url: p.url,
    setupCommand: p.setupCommand,
    copyFiles: p.copyFiles,
  }
}

/** A profile; `command` is shorthand for one command step. */
export function makeProfile({
  command,
  ...p
}: Partial<RunProfile> & Pick<RunProfile, 'id' | 'projectId' | 'name'> & { command?: string }): RunProfile {
  return {
    steps: [{ kind: 'command', name: 'run', command: command ?? '' }],
    workingDir: '',
    env: [],
    url: null,
    setupCommand: null,
    copyFiles: [],
    sortOrder: 0,
    createdAt: Date.now() - 86_400_000,
    updatedAt: Date.now() - 86_400_000,
    ...p,
  }
}

function makeRun(r: Partial<Run> & { id: string; card: Card; kind: Run['kind']; status: Run['status'] }): Run {
  const { card, ...rest } = r
  return {
    cardId: card.id,
    projectId: card.projectId,
    cardCode: card.code,
    cardTitle: card.title,
    sessionId: card.sessionId,
    model: card.model ?? 'sonnet',
    effort: card.effort ?? 'high',
    startedAt: Date.now(),
    endedAt: null,
    usage: null,
    report: null,
    error: null,
    ...rest,
  }
}

const finished = (items: TranscriptItem[]) => items.find((i) => i.type === 'finished') as Extract<TranscriptItem, { type: 'finished' }>

/** Leave uncommitted edits in a project's folder, so approving its cards is blocked until they're cleared. */
/** What the mock AI reviewer finds, when it finds something. */
export const reviewFindings: CardReview['findings'] = [
  { file: 'Assets/Scripts/Gameplay/Dash.cs', line: 42, issue: 'Debug.Log left in the dash loop. Remove it.', blocking: false },
  { file: 'Assets/Scripts/Gameplay/Dash.cs', line: 18, issue: '`cd` is unclear. Call it `cooldown`.', blocking: false },
]

/** A finding serious enough to stop an Auto-review merging. */
export const blockingFinding: CardReview['findings'][number] = {
  file: 'Assets/Scripts/Gameplay/Dash.cs',
  line: 30,
  issue: 'Null reference when dashing with no Rigidbody. Check for it.',
  blocking: true,
}

/** As `reviewer::not_merged`: why an Auto-review that ended this way doesn't merge, or null. */
function notMerged(r: CardReview): string | null {
  if (r.status === 'cancelled') return 'Not merged: cancelled.'
  if (r.status !== 'done') return 'Not merged: the review didn’t finish.'
  if (!r.checks.length) return 'Not merged: this card has no checks to verify.'
  const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`
  const failed = r.checks.filter((c) => !c.passed).length
  const blocking = r.findings.filter((f) => f.blocking).length
  const why = [
    ...(failed ? [count(failed, 'check failed', 'checks failed')] : []),
    ...(blocking ? [count(blocking, 'serious problem found', 'serious problems found')] : []),
  ]
  return why.length ? `Not merged: ${why.join(', ')}.` : null
}

/** A finished AI review on `cardId`: `findings` or nothing found. */
export function seedReview(b: MockBackend, cardId: string, findings = reviewFindings) {
  b.reviews.push({
    id: b.id('review'),
    cardId,
    status: 'done',
    summary: findings.length ? 'Two problems worth fixing.' : 'Nothing found: the changes look clean.',
    findings,
    checks: [],
    auto: false,
    notMerged: null,
    model: 'sonnet',
    usage: { costUsd: 0.08, inputTokens: 24_000, outputTokens: 900, cacheReadTokens: 0, cacheWriteTokens: 0, numTurns: 6, durationMs: 40_000 },
    error: null,
    startedAt: Date.now() - 600_000,
    endedAt: Date.now() - 560_000,
  })
}

/**
 * Two rounds of changes on a card in Review after its first run: each a
 * review sent back and a fix run with its report. Three runs in all.
 */
export function seedRunHistory(b: MockBackend, cardId: string) {
  const card = b.cards.find((c) => c.id === cardId)!
  const rounds = [
    {
      ago: 12,
      asked: 'The file ends with a newline. Make it exactly `hi`.',
      report: { summary: 'Removed the trailing newline from `hello.txt`.', testingNotes: 'Check `hello.txt` is 2 bytes.', followUps: [] },
    },
    {
      ago: 6,
      asked: 'Add a short README line about the file.',
      report: {
        summary: 'Added a line to `README.md` pointing at `hello.txt`.',
        testingNotes: 'Read the last line of `README.md`.',
        followUps: ['The README has no table of contents.'],
      },
    },
  ]
  for (const [i, r] of rounds.entries()) {
    b.addThread(card.id, 'review', r.asked, null, r.ago)
    const report: AgentReport = { status: 'complete', questions: [], ...r.report }
    b.runs.push(
      makeRun({
        id: `run-fix-${i + 1}`,
        card,
        kind: 'fix',
        status: 'complete',
        startedAt: Date.now() - r.ago * MIN,
        endedAt: Date.now() - (r.ago - 1) * MIN,
        usage: { costUsd: 0.03 * (i + 1), inputTokens: 12_000, outputTokens: 400, cacheReadTokens: 0, cacheWriteTokens: 0, numTurns: 4, durationMs: 50_000 },
        report,
      }),
    )
    b.addThread(card.id, 'report', report.summary, report, r.ago - 1)
  }
}

export function dirtyMain(b: MockBackend, projectId = 'fighter') {
  const real = cardDiffJson as unknown as CardDiff
  const files = real.files.filter((f) => f.change === 'modified')
  b.mainChanges.set(projectId, {
    source: 'main',
    base: 'main',
    branch: null,
    commits: [],
    files,
    additions: files.reduce((n, f) => n + f.additions, 0),
    deletions: files.reduce((n, f) => n + f.deletions, 0),
    uncommitted: true,
  })
}

/**
 * The demo with worktrees off and the folder dirty on another branch: an
 * edit and a new file, so starting a card opens the resolver. The live run
 * is over (its card in Review), so the folder's one agent slot is free.
 */
export function dirtyFolder(b: MockBackend, projectId = 'fighter') {
  b.projects.find((p) => p.id === projectId)!.useWorktrees = false
  for (const run of b.runs.filter((r) => r.projectId === projectId && r.status === 'running')) {
    run.status = 'complete'
    b.cards.find((c) => c.id === run.cardId)!.status = 'review'
  }
  dirtyMain(b, projectId)
  const diff = b.mainChanges.get(projectId)!
  const added: FileDiff = {
    path: 'Assets/Scripts/Debug/SpeedOverlay.cs',
    oldPath: null,
    change: 'added',
    additions: 2,
    deletions: 0,
    binary: false,
    truncated: false,
    hunks: [
      {
        header: '@@ -0,0 +1,2 @@ (new, not yet committed)',
        lines: [
          { kind: 'added', oldLine: null, newLine: 1, text: '// Shows the player speed while testing.' },
          { kind: 'added', oldLine: null, newLine: 2, text: 'public class SpeedOverlay {}' },
        ],
      },
    ],
  }
  b.mainChanges.set(projectId, { ...diff, branch: 'experiment', files: [...diff.files, added], additions: diff.additions + 2 })
}

/**
 * The demo, plus a profile of several steps: build, a look at the build
 * before going on, then a preview server.
 */
/**
 * The card's Release example: a check, release notes from Claude, a pause to
 * edit them, then the release with the notes as a file.
 */
export const releaseSteps: ProfileStep[] = [
  { kind: 'command', name: 'check', command: 'npm run check' },
  {
    kind: 'claude',
    name: 'notes',
    prompt:
      'Write release notes from git log since the last commit titled Release. One short line per user-facing change, no em dashes, skip internal changes.',
    model: 'sonnet',
    budgetUsd: null,
    allowEdits: false,
  },
  { kind: 'approve', name: 'edit-notes' },
  { kind: 'command', name: 'release', command: 'npm run release -- --bump patch --notes-file {{notes.file}}' },
]

/** The demo, with the Release example as a run profile. */
export function seedReleaseNotes(b: MockBackend) {
  seedDemo(b)
  b.runProfiles.push(makeProfile({ id: 'release-notes', projectId: 'fighter', name: 'Release', steps: releaseSteps, sortOrder: 3 }))
}

/** The demo, with a profile that asks which version bump, then makes it. */
export function seedVersionBump(b: MockBackend) {
  seedDemo(b)
  b.runProfiles.push(
    makeProfile({
      id: 'bump',
      projectId: 'fighter',
      name: 'Bump version',
      steps: [
        { kind: 'choice', name: 'bump', options: ['patch', 'minor', 'major'] },
        { kind: 'command', name: 'version', command: 'npm version {{bump}}' },
      ],
      sortOrder: 3,
    }),
  )
}

export function seedRelease(b: MockBackend) {
  seedDemo(b)
  b.runProfiles.push(
    makeProfile({
      id: 'release',
      projectId: 'fighter',
      name: 'Release preview',
      steps: [
        { kind: 'command', name: 'build', command: 'npm run build' },
        { kind: 'approve', name: 'check' },
        { kind: 'command', name: 'serve', command: 'npm run preview -- --port $PORT' },
      ],
      workingDir: 'web',
      url: 'http://localhost:$PORT',
      sortOrder: 2,
    }),
  )
}

/**
 * The demo, plus finished work tidied into batches: Walk and run (Movement)
 * and two more in the newest batch, one in an older one, and an empty one.
 */
export function seedBatches(b: MockBackend) {
  seedDemo(b)
  const day = 86_400_000
  const batch = (id: string, name: string, notes: string, daysAgo: number): Batch => ({
    id,
    projectId: 'fighter',
    name,
    notes,
    cardCount: 0,
    createdAt: Date.now() - daysAgo * day,
  })
  b.batches.push(
    batch('b-old', 'Prototype', 'The first playable.', 20),
    batch('b-empty', 'Spare', '', 10),
    batch('b-new', 'Week 41', 'Sent to testers.', 2),
  )
  b.cards.find((c) => c.id === 'c1')!.batchId = 'b-new'
  const done = (number: number, title: string, batchId: string) =>
    b.cards.push(makeCard({ id: `c${number}`, projectId: 'fighter', number, title, status: 'done', position: number, batchId }))
  done(9, 'Camera follow', 'b-new')
  done(10, 'Hit sparks', 'b-new')
  done(11, 'Grey box arena', 'b-old')
}

/**
 * The demo, plus saved Ask conversations: three for Fighter (Hitboxes asked
 * in last, with an answer, a failure and a cancelled turn) and one for Level
 * Tools.
 */
export function seedAskConversations(b: MockBackend) {
  seedDemo(b)
  const hour = 3_600_000
  const now = Date.now()
  const conversation = (id: string, projectId: string, title: string, hoursAgo: number) => {
    const at = now - hoursAgo * hour
    b.askConversations.push({ id, projectId, title, createdAt: at, updatedAt: at, sessionId: `session-${id}` })
  }
  const turn = (id: string, question: string, answer: string | null, error: string | null = null): AskTurn => ({
    id,
    question,
    answer,
    error,
    askedAt: now,
  })
  conversation('ask-runner', 'fighter', 'How does the runner pick a worktree?', 30)
  conversation('ask-hitboxes', 'fighter', 'Where are hitboxes drawn?', 1)
  conversation('ask-input', 'fighter', 'Which file handles input?', 5)
  conversation('ask-tools', 'tools', 'How are levels exported?', 2)
  b.askTurns.set('ask-runner', [turn('t1', 'How does the runner pick a worktree?', answerQuestion('How does the runner pick a worktree?'))])
  b.askTurns.set('ask-hitboxes', [
    turn('t2', 'Where are hitboxes drawn?', 'In `Assets/Scripts/Combat/HitboxGizmos.cs:12`, only in the editor.'),
    turn('t3', 'And at runtime?', null, "Claude didn't answer: an error during execution."),
    turn('t4', 'Is there a debug overlay?', null),
  ])
  b.askTurns.set('ask-input', [turn('t5', 'Which file handles input?', '`Assets/Scripts/Input/PlayerInput.cs`.')])
  b.askTurns.set('ask-tools', [turn('t6', 'How are levels exported?', 'Through `Editor/LevelExporter.cs`.')])
}

export function seedDemo(b: MockBackend) {
  const now = Date.now()
  const project: Project = {
    id: 'fighter',
    name: 'Fighter',
    key: 'FGT',
    repoPath: 'C:\\Projects\\Fighter',
    baseBranch: 'main',
    billing: 'subscription',
    permissionMode: 'acceptEdits',
    allowedTools: ['Bash(git add:*)', 'Bash(git commit:*)', 'Bash(dotnet test:*)'],
    defaultModel: 'sonnet',
    defaultEffort: 'high',
    maxConcurrent: 2,
    mcpConfigPath: null,
    brief: 'A 2D fighting game in Unity 6. Gameplay code lives in Assets/Scripts/Gameplay.',
    budgetUsd: null,
    active: true,
    pushAfterMerge: false,
    useWorktrees: true,
    reviewInstructions: '',
    favourite: false,
    cardMakerFolder: false,
    autoReview: false,
    createdAt: now - 7 * 86_400_000,
    updatedAt: now - 86_400_000,
  }
  const tools: Project = { ...project, id: 'tools', name: 'Level Tools', key: 'LVL', repoPath: 'C:\\Projects\\LevelTools', brief: '' }
  b.projects.push(project, tools)
  b.projectTypes.set(project.id, 'unity')
  b.projectTypes.set(tools.id, 'web')
  b.remotes.set(project.id, { url: 'https://github.com/hitbox-dev/fighter.git', github: 'hitbox-dev/fighter', unpushed: 2 })
  b.docs.set(project.id, {
    'README.md': [
      '# Fighter',
      '',
      'A 2D fighting game in Unity 6. These pages cover how the game is put together.',
      '',
      '- **Gameplay**: movement, combat and hitboxes.',
      '- **Tools**: the level editor and build scripts.',
    ].join('\n'),
    'gameplay/movement.md': [
      '# Movement',
      '',
      '`PlayerController` reads input each frame and moves the fighter along the ground plane.',
      '',
      '| Action | Speed |',
      '| --- | --- |',
      '| Walk | 5 |',
      '| Run | 9 |',
      '',
      'Dashing is planned, not built.',
    ].join('\n'),
    'gameplay/hitboxes.md': [
      '# Hitboxes',
      '',
      'Every attack has frame data: startup, active and recovery frames.',
      '',
      '```csharp',
      'public struct FrameData { public int Startup, Active, Recovery; }',
      '```',
    ].join('\n'),
    'tools/build.md': '# Building\n\nRun `Build > Windows` from the menu. Builds land in `Builds/`.',
  })
  const repo = (fullName: string, description: string, isPrivate: boolean, daysAgo: number): GithubRepo => ({
    fullName,
    description,
    private: isPrivate,
    defaultBranch: 'main',
    url: `https://github.com/${fullName}`,
    updatedAt: new Date(now - daysAgo * 86_400_000).toISOString(),
  })
  b.githubRepos.push(
    repo('hitbox-dev/fighter', 'A 2D fighting game in Unity 6.', true, 0),
    repo('hitbox-dev/netcode-lab', 'Rollback netcode experiments.', true, 3),
    repo('hitbox-studio/frame-data', 'Frame data tables and tooling.', false, 12),
    repo('hitbox-dev/dotfiles', '', false, 40),
  )

  const cp = (id: string, name: string, sortOrder: number, after: string | null, description = ''): Checkpoint => ({
    id,
    projectId: project.id,
    name,
    description,
    sortOrder,
    afterCheckpointId: after,
    completedOverride: false,
    createdAt: now,
  })
  b.runProfiles.push(
    makeProfile({
      id: 'web',
      projectId: project.id,
      name: 'Web preview',
      command: 'npm run dev -- --port $PORT',
      workingDir: 'web',
      env: [{ key: 'NODE_ENV', value: 'development' }],
      url: 'http://localhost:$PORT',
      setupCommand: 'npm install',
      copyFiles: ['web/.env.local'],
      sortOrder: 0,
    }),
    makeProfile({ id: 'tests', projectId: project.id, name: 'Edit mode tests', command: 'dotnet test', sortOrder: 1 }),
  )

  b.checkpoints.push(
    cp('movement', 'Movement', 0, null, 'The player walks, runs and jumps.'),
    cp('combat', 'Combat', 1, 'movement', 'Attacks, hitboxes and damage.'),
    cp('ui', 'UI polish', 2, null, 'Menus and HUD.'),
  )

  const card = (number: number, title: string, status: CardStatus, extra: Partial<Card> = {}) => {
    const c = makeCard({ id: `c${number}`, projectId: project.id, number, title, status, position: number, ...extra })
    b.cards.push(c)
    return c
  }

  const walked = card(1, 'Walk and run', 'done', { checkpointId: 'movement', prompt: 'CharacterController-based walk and run.', tags: [{ label: 'Player' }], mergedCommit: 'a41c9e07d2' })
  card(2, 'Jump with coyote time', 'queued', { checkpointId: 'movement', priority: 'urgent', prompt: 'Jump on Space with 0.1s coyote time.', tags: [{ label: 'Player' }, { label: 'Input', tone: 'accent' }] })
  card(3, 'Dash ability', 'queued', {
    checkpointId: 'combat',
    // Builds on Walk (done) and Jump (still queued): waits on FGT-2.
    dependsOn: ['c1', 'c2'],
    priority: 'high',
    model: 'opus',
    tags: [{ label: 'player' }, { label: 'input', tone: 'accent' }],
    prompt: 'Add a dash on Shift with an 8-frame i-frame window.\nUse the new Input System.',
    acceptance: [
      { id: 'a1', text: 'Dash covers 3 units', done: false },
      { id: 'a2', text: 'Cooldown of 0.5s', done: false },
    ],
  })
  const working = card(4, 'Pause menu', 'running', { checkpointId: 'ui', prompt: 'A pause menu on Escape: Resume, Settings, Quit.', sessionId: 's4', branch: 'factory/fgt-4-c4', worktreePath: 'C:\\worktrees\\fgt-4' })
  const asking = card(5, 'Save system', 'needs_input', { kind: 'system', prompt: 'Add a save system.', sessionId: 's5', branch: 'factory/fgt-5-c5', worktreePath: 'C:\\worktrees\\fgt-5' })
  const review = card(6, 'Hello file', 'review', { kind: 'task', model: 'haiku', prompt: 'Create hello.txt containing hi.', sessionId: 's6', branch: 'factory/fgt-6-c6', worktreePath: 'C:\\worktrees\\fgt-6' })
  card(7, 'Main menu', 'backlog', { checkpointId: 'ui', priority: 'low', prompt: 'Title screen with Play / Quit.', tags: [{ label: 'UI' }] })
  const failed = card(8, 'Story intro', 'needs_input', { kind: 'research', model: 'haiku', budgetUsd: 0.01, prompt: 'Write a 300-word intro story.', sessionId: 's8' })

  // A live run: the complete recording, minus its ending.
  const live = makeRun({ id: 'run-live', card: working, kind: 'initial', status: 'running', startedAt: now - 2 * MIN })
  b.runs.push(live)
  b.appendEvent(live.id, { type: 'user_message', text: `# Card ${working.code}: ${working.title}\n\n${working.prompt}` })
  complete.filter((i) => i.type !== 'finished').forEach((i) => b.appendEvent(live.id, i))

  // Needs input: questions in the thread.
  const ni = finished(needsInput)
  const askRun = makeRun({ id: 'run-ask', card: asking, kind: 'initial', status: 'needs_input', startedAt: now - 40 * MIN, endedAt: now - 38 * MIN, usage: ni.usage, report: ni.report })
  b.runs.push(askRun)
  needsInput.forEach((i) => b.appendEvent(askRun.id, i))
  b.addThread(asking.id, 'report', ni.report!.summary, ni.report, 38)

  // Review: a finished report with testing notes.
  const done = finished(complete)
  const reviewReport: AgentReport = { ...done.report!, testingNotes: 'Open hello.txt at the repo root. It should read exactly "hi".', followUps: [] }
  const reviewRun = makeRun({ id: 'run-review', card: review, kind: 'initial', status: 'complete', startedAt: now - 15 * MIN, endedAt: now - 14 * MIN, usage: done.usage, report: reviewReport })
  b.runs.push(reviewRun)
  complete.forEach((i) => b.appendEvent(reviewRun.id, i))
  b.addThread(review.id, 'report', reviewReport.summary, reviewReport, 14)

  // Done, with things the agent left for later: the board card shows a count.
  const walkReport: AgentReport = {
    ...done.report!,
    followUps: ['Walking has no footstep sounds yet.', 'Run speed isn’t tunable from the settings menu.'],
  }
  const walkRun = makeRun({ id: 'run-walk', card: walked, kind: 'initial', status: 'complete', startedAt: now - 3 * 86_400_000, endedAt: now - 3 * 86_400_000 + MIN, usage: done.usage, report: walkReport })
  b.runs.push(walkRun)
  complete.forEach((i) => b.appendEvent(walkRun.id, i))
  b.addThread(walked.id, 'report', walkReport.summary, walkReport, 3 * 24 * 60)

  // Failed: budget.
  const bf = finished(budget)
  const failRun = makeRun({ id: 'run-fail', card: failed, kind: 'initial', status: 'failed', startedAt: now - 90 * MIN, endedAt: now - 89 * MIN, usage: bf.usage, error: 'it reached the card\'s budget (Reached maximum budget ($0.01))' })
  b.runs.push(failRun)
  budget.forEach((i) => b.appendEvent(failRun.id, i))
  b.addThread(failed.id, 'system', "The run ended without finishing: it reached the card's budget (Reached maximum budget ($0.01))", null, 89)

  b.rateLimit = (complete.find((i) => i.type === 'rate_limit') as Extract<TranscriptItem, { type: 'rate_limit' }>).limit

  // A month of usage, deterministic so the charts look the same every load.
  let seed = 42
  const rnd = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646
  const models = ['sonnet', 'sonnet', 'sonnet', 'opus', 'haiku', 'fable']
  const pool = b.cards.filter((c) => c.projectId === project.id)
  for (let day = 0; day < 30; day++) {
    if (day % 7 === 6) continue // a quiet day each week
    const runs = 1 + Math.floor(rnd() * 5)
    for (let i = 0; i < runs; i++) {
      const card = pool[Math.floor(rnd() * pool.length)]
      const model = card.model ?? models[Math.floor(rnd() * models.length)]
      const scale = model === 'fable' ? 2.4 : model === 'opus' ? 1.2 : model === 'haiku' ? 0.04 : 0.35
      b.usage.push({
        runId: `u${day}-${i}`,
        projectId: rnd() < 0.15 ? tools.id : project.id,
        cardId: card.id,
        cardCode: card.code,
        cardTitle: card.title,
        model,
        status: 'complete',
        startedAt: now - day * 86_400_000 - i * 3_600_000,
        costUsd: Math.round(scale * (0.4 + rnd()) * 1e4) / 1e4,
        inputTokens: Math.round(40_000 + rnd() * 400_000),
        outputTokens: Math.round(1_000 + rnd() * 20_000),
      })
    }
  }
}
