import { useRef, useState } from 'react'
import { CheckCheck, Eraser, Eye, FileDiff, FolderLock, Play, Sparkles, Square, Undo2 } from 'lucide-react'
import { errorMessage } from '../api/client'
import { useCards, useCheckpoints, useCreateCard, useDeleteCard, useProject, useUpdateCard } from '../api/queries'
import { useCardProfileSetups, useProfileRuns, useRunProfiles, useStartProfileRun } from '../api/profiles'
import { isMainDirty, useCardDiff, useCardRuns, useCardThread, useRunActions, useStopRun } from '../api/runs'
import type { Card, CardKind, CardPriority, ChecklistItem } from '../bindings'
import { Conversation } from '../components/agent/Conversation'
import { DiffView } from '../components/agent/DiffView'
import type { ComposerMode } from '../components/agent/Conversation'
import { formatAgo, formatCost } from '../components/agent/format'
import { RunStatusBadge } from '../components/agent/RunStatus'
import { KanbanCardEditor } from '../components/kanban/KanbanCardEditor'
import { DependsOnField } from '../components/kanban/DependsOnField'
import { RunButton } from '../components/run/RunButton'
import type { KanbanCardDraft } from '../components/kanban/KanbanCardEditor'
import { Badge } from '../components/ui/Badge'
import { Button } from '../components/ui/Button'
import { Checklist, ChecklistProgress } from '../components/ui/Checklist'
import { MarkdownField } from '../components/ui/MarkdownField'
import { Overlay, OverlayField, OverlaySection } from '../components/ui/Overlay'
import { SelectField } from '../components/ui/SelectField'
import { TextField } from '../components/ui/TextField'
import { useToast } from '../components/ui/Toast'
import {
  EFFORTS,
  KINDS,
  MODELS,
  PRIORITIES,
  canDiscard,
  effortLabel,
  folderHolder,
  modelLabel,
  PLACES,
  placeFromValue,
  placeLabel,
  placeValue,
  statusTitle,
  tagsInUse,
  trackColour,
  tracksOf,
  queuedMessage,
  waitingOnCard,
} from '../domain'
import { AiReviewSection } from './AiReviewSection'
import { AttachmentsSection } from './AttachmentsSection'
import { DiscardDialog } from './DiscardDialog'
import { ProfileRunPanel } from './ProfileRunPanel'
import { RevertDialog, canRevert } from './RevertDialog'

/**
 * The editor's draft for a card. Empty strings mean "not set": no checkpoint,
 * the project's default model / effort / place, no budget.
 */
interface CardDraft extends KanbanCardDraft {
  kind: CardKind
  priority: CardPriority
  details: string
  acceptance: ChecklistItem[]
  checkpointId: string
  /** Card ids this one waits on. */
  dependsOn: string[]
  model: string
  effort: string
  /** Where it works: '', 'worktree' or 'folder'. */
  place: string
  budget: string
}

const STARTER_PROMPT = ''

/** A new card's draft so far, written out as a Generate request. */
function generateRequest(d: CardDraft) {
  const parts = [d.title, d.description, d.details].map((s) => s.trim()).filter(Boolean)
  const criteria = d.acceptance.map((a) => a.text.trim()).filter(Boolean)
  if (criteria.length) parts.push(criteria.map((c) => `- ${c}`).join('\n'))
  return parts.join('\n\n')
}

export function CardEditor({
  projectId,
  open,
  card,
  isNew,
  defaultCheckpointId,
  onClose,
  onGenerate,
  onApproveBlocked,
  onRevertBlocked,
  onStartBlocked,
}: {
  projectId: string
  open: boolean
  card: Card | null
  isNew: boolean
  defaultCheckpointId: string | null
  onClose: () => void
  /** Hand a new card over to Generate, with what's been typed so far as the request. */
  onGenerate?: (request: string) => void
  /** Approving was blocked by uncommitted changes in the project folder: open the resolver. */
  onApproveBlocked?: (card: Card) => void
  /** Reverting was blocked the same way. */
  onRevertBlocked?: (card: Card) => void
  /** So was starting (a card in the project folder). */
  onStartBlocked?: (card: Card) => void
}) {
  const project = useProject(projectId)
  const checkpoints = useCheckpoints(projectId)
  const cards = useCards(projectId)
  const create = useCreateCard(projectId)
  const update = useUpdateCard()
  const remove = useDeleteCard(projectId)
  const toast = useToast()
  const actions = useRunActions(projectId)
  const stop = useStopRun()
  const thread = useCardThread(card?.id)
  const runs = useCardRuns(card?.id)
  const hasWork = !!card && (!!card.branch || card.status === 'done')
  const diff = useCardDiff(hasWork ? card?.id : undefined, card?.status === 'running')
  const [showDiff, setShowDiff] = useState(false)
  const [reverting, setReverting] = useState(false)
  const [discarding, setDiscarding] = useState(false)
  const profiles = useRunProfiles(projectId)
  const profileRuns = useProfileRuns(card?.id)
  const setups = useCardProfileSetups(card?.worktreePath ? card.id : undefined)
  const startProfile = useStartProfileRun()
  // AI review findings on their way into Request changes.
  const [toRequest, setToRequest] = useState<{ text: string; key: number }>()
  // The in-flight save, so a run action can wait for edits to land first.
  const pendingSave = useRef<Promise<unknown> | null>(null)

  const cps = checkpoints.data ?? []
  const tracks = tracksOf(cps)
  const tagSuggestions = tagsInUse(cards.data ?? [])
  const defaults = project.data
  // This card's branch is checked out in the project folder, so no other folder card can start.
  const holdsFolder = !!card && !!defaults && folderHolder(defaults, cards.data ?? [])?.id === card.id
  // A started card keeps the place it started in until its changes are discarded.
  const placeFixed = !!card?.worktreePath

  const draft: CardDraft | null = isNew
    ? {
        title: '',
        description: STARTER_PROMPT,
        columnId: 'backlog',
        assigneeId: null,
        tags: [],
        kind: 'feature',
        priority: 'normal',
        details: '',
        acceptance: [],
        checkpointId: defaultCheckpointId ?? '',
        dependsOn: [],
        model: '',
        effort: '',
        place: '',
        budget: '',
      }
    : card
      ? {
          title: card.title,
          description: card.prompt,
          columnId: card.status,
          assigneeId: null,
          tags: card.tags.map((t) => ({ label: t.label, tone: t.tone ?? undefined })),
          kind: card.kind,
          priority: card.priority,
          details: card.details,
          acceptance: card.acceptance,
          checkpointId: card.checkpointId ?? '',
          dependsOn: card.dependsOn,
          model: card.model ?? '',
          effort: card.effort ?? '',
          place: placeValue(card.useWorktree),
          budget: card.budgetUsd === null ? '' : String(card.budgetUsd),
        }
      : null

  function save(d: CardDraft) {
    const budget = d.budget.trim() === '' ? null : Number(d.budget)
    const fields = {
      title: d.title,
      kind: d.kind,
      priority: d.priority,
      prompt: d.description,
      details: d.details,
      acceptance: d.acceptance,
      tags: d.tags.map((t) => ({ label: t.label, tone: t.tone ?? null })),
      checkpointId: d.checkpointId || null,
      dependsOn: d.dependsOn,
      model: d.model || null,
      effort: d.effort || null,
      // Left out once started: it's fixed, and the server refuses a change.
      ...(placeFixed ? {} : { useWorktree: placeFromValue(d.place) }),
      budgetUsd: budget !== null && Number.isFinite(budget) && budget > 0 ? budget : null,
    }
    const onError = (e: unknown) => toast.error(`Couldn’t save: ${errorMessage(e)}`)
    if (isNew) {
      pendingSave.current = create.mutateAsync(fields).then((c) => toast.success(`${c.code} created.`), onError)
    } else if (card) {
      pendingSave.current = update.mutateAsync({ id: card.id, patch: fields }).catch(onError)
    }
  }

  /** Save pending edits (if any), wait for them to land, then act. */
  async function afterSaving(ctx: { dirty: boolean; save: () => boolean }, act: () => void) {
    if (ctx.dirty) {
      if (!ctx.save()) return
      await pendingSave.current
    }
    act()
  }

  const fail = (what: string) => (e: unknown) => toast.error(`${what}: ${errorMessage(e)}`)

  // Run profiles: the card's work, running from its worktree.
  const runOptions =
    card?.worktreePath && profiles.data?.length ? (
      <RunButton
        profiles={profiles.data}
        setupRan={setups.data}
        running={(profileRuns.data ?? []).filter((r) => r.endedAt === null).map((r) => r.profileId)}
        waiting={(profileRuns.data ?? []).filter((r) => r.status === 'awaiting_approval').map((r) => r.profileId)}
        agentWorking={card.status === 'running'}
        cardCode={card.code}
        pending={startProfile.isPending}
        onRun={(profileId, rerunSetup) => runProfile(card.id, profileId, rerunSetup)}
      />
    ) : null
  function runProfile(cardId: string, profileId: string, rerunSetup: boolean) {
    startProfile.mutate({ cardId, profileId, rerunSetup }, { onError: fail('Couldn’t run') })
  }
  const runSection =
    card && profileRuns.data?.length ? (
      <OverlaySection title="Run">
        {profileRuns.data.map((r) => (
          <ProfileRunPanel
            key={r.id}
            run={r}
            onRunAgain={card.worktreePath ? () => runProfile(card.id, r.profileId, false) : undefined}
          />
        ))}
      </OverlaySection>
    ) : null

  const composerMode: ComposerMode | null =
    card?.status === 'needs_input' ? 'answer' : card?.status === 'review' ? 'review' : null
  const runningRun = runs.data?.find((r) => r.status === 'running')
  // While an agent is on the card, or waiting on you, the conversation is the
  // point of opening it, so it goes first, above the prompt.
  const conversationFirst = card?.status === 'running' || card?.status === 'needs_input' || card?.status === 'review'
  const agentSection = card ? (
    <OverlaySection title="Agent">
      <Conversation
        thread={thread.data ?? []}
        composer={
          composerMode
            ? {
                mode: composerMode,
                pending: actions.answer.isPending || actions.requestChanges.isPending,
                insert: composerMode === 'review' ? toRequest : undefined,
                onSubmit: (text) =>
                  (composerMode === 'answer' ? actions.answer : actions.requestChanges).mutate(
                    { cardId: card.id, text },
                    { onError: fail('Couldn’t send') },
                  ),
              }
            : undefined
        }
      />
    </OverlaySection>
  ) : null
  const reviewSection =
    card?.status === 'review' ? (
      <AiReviewSection card={card} onUseFindings={(text) => setToRequest((t) => ({ text, key: (t?.key ?? 0) + 1 }))} />
    ) : null

  // Any other card in the project, bar the ones already waiting on this one.
  const loops = card ? waitingOnCard(card.id, cards.data ?? []) : new Set<string>()
  const dependencyOptions = (cards.data ?? [])
    .filter((c) => c.id !== card?.id)
    .sort((a, b) => a.number - b.number)
    .map((c) => ({
      id: c.id,
      code: c.code,
      title: c.title,
      status: statusTitle(c.status),
      done: c.status === 'done',
      loops: loops.has(c.id),
    }))

  const checkpointOptions = [
    { value: '', label: 'No checkpoint', description: 'Can start any time' },
    ...cps.map((c) => {
      const t = tracks.get(c.id)
      return {
        value: c.id,
        label: c.name,
        description: t && t.id !== c.id ? `${t.name} track` : 'Starts a track',
        leading: (
          <span
            aria-hidden="true"
            className="h-2 w-2 rounded-full"
            style={{ background: t ? trackColour(t.index) : undefined }}
          />
        ),
      }
    }),
  ]

  /** What the card's state lets you do next: start it, stop it, approve it. */
  function statusActions(ctx: { dirty: boolean; save: () => boolean }) {
    if (!card) return null
    switch (card.status) {
      case 'backlog':
      case 'queued':
        return (
          <Button
            variant="accent"
            icon={Play}
            loading={actions.start.isPending}
            onClick={() =>
              void afterSaving(ctx, () =>
                actions.start.mutate(card.id, {
                  onSuccess: (r) =>
                    r.kind === 'queued'
                      ? toast.show(queuedMessage(card.code, r.waitingOn, r.holder))
                      : toast.success(`${card.code} handed to an agent.`),
                  onError: (e) =>
                    isMainDirty(e) && onStartBlocked ? onStartBlocked(card) : fail('Couldn’t start')(e),
                }),
              )
            }
          >
            {ctx.dirty ? 'Save & start' : 'Start now'}
          </Button>
        )
      case 'running':
        return (
          <>
            {runningRun && (
              <Button
                variant="ghost"
                icon={Eye}
                onClick={() => (window.location.hash = `#/agents?run=${runningRun.id}`)}
              >
                Watch live
              </Button>
            )}
            <Button
              variant="danger"
              icon={Square}
              loading={stop.isPending}
              disabled={!runningRun}
              onClick={() => runningRun && stop.mutate(runningRun.id, { onError: fail('Couldn’t stop') })}
            >
              Stop
            </Button>
          </>
        )
      case 'review':
        return (
          <Button
            variant="primary"
            icon={CheckCheck}
            loading={actions.approve.isPending}
            onClick={() =>
              void afterSaving(ctx, () =>
                actions.approve.mutate(card.id, {
                  onSuccess: () => toast.success(`${card.code} approved and merged.`),
                  onError: (e) =>
                    isMainDirty(e) && onApproveBlocked ? onApproveBlocked(card) : fail('Couldn’t merge')(e),
                }),
              )
            }
          >
            Approve & merge
          </Button>
        )
      case 'done':
        return canRevert(card) ? (
          <Button icon={Undo2} onClick={() => setReverting(true)}>
            Revert
          </Button>
        ) : null
      default:
        return null
    }
  }

  return (
    <>
      <KanbanCardEditor<CardDraft>
        open={open && draft !== null && !!defaults}
        onClose={onClose}
        card={draft}
        isNew={isNew}
        code={card?.code}
        columns={[]}
        fields={{ status: false, assignee: false }}
        tagSuggestions={tagSuggestions}
        descriptionLabel="Prompt"
        descriptionEmpty="No prompt"
        descriptionPlaceholder="What should the agent build? Be specific about behaviour, scope, and where it lives in the codebase."
        onSave={save}
        onDelete={card ? () => remove.mutate(card.id, { onError: (e) => toast.error(errorMessage(e)) }) : undefined}
        before={
          conversationFirst || runSection ? (
            <>
              {conversationFirst && agentSection}
              {reviewSection}
              {runSection}
            </>
          ) : undefined
        }
        footerActions={(ctx) =>
          card ? (
            <>
              {runOptions}
              {canDiscard(card) && (
                <Button variant="ghost" icon={Eraser} onClick={() => setDiscarding(true)}>
                  Discard changes
                </Button>
              )}
              {statusActions(ctx)}
            </>
          ) : (
            isNew &&
            onGenerate && (
              <Button variant="ghost" icon={Sparkles} onClick={() => onGenerate(generateRequest(ctx.draft))}>
                Generate
              </Button>
            )
          )
        }
        aside={({ draft, update }) => (
          <>
            {card && (
              <OverlayField label="Status">
                <Badge tone={card.status === 'done' ? 'accent' : card.status === 'needs_input' ? 'warn' : 'neutral'}>
                  {statusTitle(card.status)}
                </Badge>
                {holdsFolder && (
                  <p className="mt-1.5 flex items-center gap-1 text-xs text-warn">
                    <FolderLock size={12} strokeWidth={1.75} aria-hidden="true" />
                    Using the project folder
                  </p>
                )}
              </OverlayField>
            )}
            <SelectField
              label="Kind"
              value={draft.kind}
              onChange={(v) => update({ kind: v as CardKind })}
              options={KINDS.map((k) => ({ value: k.value, label: k.label }))}
            />
            <SelectField
              label="Priority"
              value={draft.priority}
              onChange={(v) => update({ priority: v as CardPriority })}
              options={PRIORITIES.map((p) => ({
                value: p.value,
                label: p.label,
                leading: <p.icon size={13} strokeWidth={2} aria-hidden="true" className={p.colour} />,
              }))}
            />
            <SelectField
              label="Checkpoint"
              value={draft.checkpointId}
              onChange={(checkpointId) => update({ checkpointId })}
              options={checkpointOptions}
            />
            <DependsOnField
              value={draft.dependsOn}
              onChange={(dependsOn) => update({ dependsOn })}
              options={dependencyOptions}
              hint="Starts once these are done."
            />
            <SelectField
              label="Model"
              value={draft.model}
              onChange={(model) => update({ model })}
              options={[
                { value: '', label: `Project default (${modelLabel(defaults?.defaultModel ?? 'sonnet')})` },
                ...MODELS,
              ]}
            />
            <SelectField
              label="Effort"
              value={draft.effort}
              onChange={(effort) => update({ effort })}
              options={[
                { value: '', label: `Project default (${effortLabel(defaults?.defaultEffort ?? 'high')})` },
                ...EFFORTS,
              ]}
            />
            <SelectField
              label="Works in"
              value={draft.place}
              onChange={(place) => update({ place })}
              disabled={placeFixed}
              options={[
                { value: '', label: `Project default (${placeLabel(defaults?.useWorktrees ?? true)})` },
                ...PLACES,
              ]}
              hint={
                placeFixed
                  ? `Started in ${card?.worktreePath === defaults?.repoPath ? 'the project folder' : 'its worktree'}. Discard changes to move it.`
                  : undefined
              }
            />
            <TextField
              label="Budget (USD)"
              value={draft.budget}
              onChange={(budget) => update({ budget: budget.replace(/[^0-9.]/g, '') })}
              inputMode="decimal"
              placeholder="No limit"
              hint="Per run. The agent stops when it's reached."
            />
          </>
        )}
      >
        {({ draft, update }) => (
          <>
            <MarkdownField
              label="Details"
              value={draft.details}
              onChange={(details) => update({ details })}
              placeholder="Supporting context: design notes, references, constraints, related systems."
              empty="No details"
              editing={isNew}
              rows={4}
            />
            <OverlaySection title="Acceptance criteria" actions={<ChecklistProgress items={draft.acceptance} />}>
              <Checklist
                items={draft.acceptance}
                onChange={(acceptance) => update({ acceptance })}
                placeholder="Add a criterion the work must meet…"
              />
            </OverlaySection>
            {!conversationFirst && agentSection}
            {hasWork && diff.data && diff.data.source !== 'none' && (
              <OverlaySection
                title="Changes"
                actions={
                  <Button size="sm" variant="ghost" notch="none" icon={FileDiff} onClick={() => setShowDiff(true)}>
                    View changes
                  </Button>
                }
              >
                <p className="text-xs text-fg-secondary">
                  {diff.data.files.length} file{diff.data.files.length === 1 ? '' : 's'} changed{' '}
                  <span className="font-mono text-accent">+{diff.data.additions}</span>{' '}
                  <span className="font-mono text-danger">−{diff.data.deletions}</span>
                  {diff.data.uncommitted && <span className="text-warn"> · some not committed yet</span>}
                </p>
                <ul className="mt-1 flex flex-col">
                  {diff.data.files.slice(0, 6).map((f) => (
                    <li key={f.path} className="truncate font-mono text-[11px] text-fg-faint">
                      {f.path}
                    </li>
                  ))}
                  {diff.data.files.length > 6 && (
                    <li className="text-[11px] text-fg-faint">and {diff.data.files.length - 6} more</li>
                  )}
                </ul>
              </OverlaySection>
            )}
            {card && (runs.data?.length ?? 0) > 0 && (
              <OverlaySection title="Runs">
                <ul className="flex flex-col">
                  {runs.data!.map((r) => (
                    <li
                      key={r.id}
                      className="flex items-center gap-3 border-b border-line py-2 text-xs last:border-b-0"
                    >
                      <RunStatusBadge status={r.status} />
                      <span className="text-fg-secondary capitalize">
                        {r.kind === 'initial' ? 'First run' : r.kind}
                      </span>
                      <span className="font-mono text-fg-faint">{modelLabel(r.model)}</span>
                      <span className="text-fg-faint">{formatAgo(r.startedAt)}</span>
                      {r.usage && <span className="font-mono text-fg-faint">{formatCost(r.usage.costUsd)}</span>}
                      <a
                        href={`#/agents?run=${r.id}`}
                        className="ml-auto text-fg-muted underline-offset-2 hover:text-fg hover:underline"
                      >
                        Transcript
                      </a>
                    </li>
                  ))}
                </ul>
              </OverlaySection>
            )}
            {card ? (
              <AttachmentsSection card={card} projectId={projectId} />
            ) : (
              <OverlaySection title="Attachments">
                <p className="text-xs text-fg-faint">Create the card first, then add designs, screenshots and files.</p>
              </OverlaySection>
            )}
          </>
        )}
      </KanbanCardEditor>
      {card && diff.data && (
        <Overlay
          open={showDiff}
          onClose={() => setShowDiff(false)}
          eyebrow={card.code}
          title={`Changes: ${card.title}`}
          size="xl"
        >
          <DiffView diff={diff.data} className="h-[70vh]" />
        </Overlay>
      )}
      <DiscardDialog projectId={projectId} card={discarding ? card : null} onClose={() => setDiscarding(false)} />
      <RevertDialog
        projectId={projectId}
        card={reverting ? card : null}
        onClose={() => setReverting(false)}
        onBlocked={onRevertBlocked}
      />
    </>
  )
}
