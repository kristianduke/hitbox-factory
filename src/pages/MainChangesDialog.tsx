import { useState } from 'react'
import { Archive, CheckCheck, GitCommitHorizontal, LoaderCircle, Play, Sparkles, Undo2, X } from 'lucide-react'
import { errorMessage } from '../api/client'
import { useProject } from '../api/queries'
import {
  isMainDirty,
  useCancelMainResolution,
  useClearMain,
  useMainChanges,
  useMainResolutionSteps,
  useResolveMain,
  useRunActions,
} from '../api/runs'
import type { Card, CardDiff, MainResolution, StartOutcome } from '../bindings'
import { DiffView } from '../components/agent/DiffView'
import { Button } from '../components/ui/Button'
import { Dialog } from '../components/ui/Dialog'
import { Skeleton } from '../components/ui/Loading'
import { Markdown } from '../components/ui/Markdown'
import { Overlay } from '../components/ui/Overlay'
import { TextField } from '../components/ui/TextField'
import { useToast } from '../components/ui/Toast'
import { queuedMessage } from '../domain'

type Action = 'commit' | 'stash' | 'discard'

/** What was blocked, to finish once the folder is clean. */
export type BlockedAction = 'approve' | 'revert' | 'start'

/**
 * Approving merges into the project folder, and it has uncommitted changes:
 * show them, let the user commit, stash or discard them, then finish the
 * approve that was blocked. Discarding asks first; nothing is thrown away
 * without a yes. Or hand them to an agent (Resolve with AI), which commits or
 * stashes them and says what it did; once the folder is clean, Approve &
 * Merge finishes the approve. A blocked revert goes the same way, finished
 * by Revert. So does a blocked start (a card in the project folder runs the
 * agent in the folder itself), finished by Start: there new files count too,
 * and the changes are cleared on whichever branch is checked out.
 */
export function MainChangesDialog({
  projectId,
  card,
  action = 'approve',
  onClose,
}: {
  projectId: string
  /** The card whose approve (or revert, or start) was blocked; null: closed. */
  card: Card | null
  action?: BlockedAction
  onClose: () => void
}) {
  if (!card) return null
  return <Resolver projectId={projectId} card={card} action={action} onClose={onClose} />
}

const FINISH = {
  approve: { verb: 'Merging', button: 'Approve & merge', icon: CheckCheck, done: 'approved and merged', failed: 'Couldn’t merge', ready: 'merge' },
  revert: { verb: 'Reverting', button: 'Revert', icon: Undo2, done: 'reverted', failed: 'Couldn’t revert', ready: 'revert' },
  start: { verb: 'Starting', button: 'Start', icon: Play, done: 'handed to an agent', failed: 'Couldn’t start', ready: 'start' },
}

function Resolver({
  projectId,
  card,
  action,
  onClose,
}: {
  projectId: string
  card: Card
  action: BlockedAction
  onClose: () => void
}) {
  const project = useProject(projectId)
  // A start needs new files cleared too, on whatever branch is checked out.
  const purpose = action === 'start' ? 'start' : 'merge'
  const changes = useMainChanges(projectId, purpose)
  const clear = useClearMain(projectId, purpose)
  const actions = useRunActions(projectId)
  const finish = actions[action]
  const copy = FINISH[action]
  const toast = useToast()
  const [committing, setCommitting] = useState(false)
  const [message, setMessage] = useState('')
  const [discarding, setDiscarding] = useState(false)
  // What was done last, so its button keeps spinning through the approve after it.
  const [last, setLast] = useState<Action | null>(null)
  const resolve = useResolveMain(projectId, purpose)
  const cancelAi = useCancelMainResolution()
  const [aiId, setAiId] = useState<string | null>(null)
  const [aiCancelled, setAiCancelled] = useState(false)
  const steps = useMainResolutionSteps(aiId)

  const base = project.data?.baseBranch ?? 'main'
  // Where the changes are: the base branch for a merge; for a start, whatever is checked out.
  const branch = changes.data?.branch ?? base
  const files = changes.data?.files ?? []
  const clean = changes.isSuccess && files.length === 0
  const busy =
    clear.commit.isPending || clear.stash.isPending || clear.discard.isPending || finish.isPending || resolve.isPending

  function resolveWithAi() {
    if (busy) return
    const id = crypto.randomUUID()
    setAiId(id)
    setAiCancelled(false)
    resolve.mutate(id)
  }

  function cancelResolution() {
    if (!aiId) return
    setAiCancelled(true)
    cancelAi.mutate(aiId)
  }

  function close() {
    if (resolve.isPending && aiId) cancelAi.mutate(aiId)
    onClose()
  }

  /** The approve (or revert, or start) that was blocked. Still dirty: show what's left. */
  function retry() {
    finish.mutate(card.id, {
      onSuccess: (r: StartOutcome | null) => {
        if (r?.kind === 'queued') toast.show(queuedMessage(card.code, r.waitingOn))
        else toast.success(`${card.code} ${copy.done}.`)
        onClose()
      },
      onError: (e) => {
        if (isMainDirty(e)) return void changes.refetch()
        toast.error(`${copy.failed}: ${errorMessage(e)}`)
        onClose()
      },
    })
  }

  const after = (step: Action, done: string) => {
    setLast(step)
    return {
      onSuccess: (left: CardDiff) => {
        toast.show(done)
        if (left.files.length === 0) retry()
      },
      onError: (e: unknown) => toast.error(errorMessage(e)),
    }
  }

  function commit() {
    if (!message.trim() || busy) return
    setCommitting(false)
    clear.commit.mutate(message, after('commit', 'Changes committed.'))
  }

  const spinning = (step: Action) => clear[step].isPending || (finish.isPending && last === step)

  return (
    <>
      <Overlay
        open
        onClose={close}
        eyebrow={card.code}
        title="Uncommitted changes"
        description={`${copy.verb} needs a clean ${action === 'start' ? 'project folder' : base}. Commit, stash or discard these first.`}
        size="xl"
        footer={
          clean ? (
            <Button variant="primary" icon={copy.icon} loading={finish.isPending} onClick={retry}>
              {copy.button}
            </Button>
          ) : (
            <>
              {resolve.isPending ? (
                <Button variant="ghost" icon={X} loading={cancelAi.isPending} onClick={cancelResolution}>
                  Cancel
                </Button>
              ) : (
                <Button icon={Sparkles} disabled={busy || !changes.isSuccess} onClick={resolveWithAi}>
                  Resolve with AI
                </Button>
              )}
              <Button
                variant="danger"
                icon={Undo2}
                disabled={busy || !changes.isSuccess}
                loading={spinning('discard')}
                onClick={() => setDiscarding(true)}
              >
                Discard
              </Button>
              <Button
                icon={Archive}
                disabled={busy || !changes.isSuccess}
                loading={spinning('stash')}
                onClick={() => clear.stash.mutate(undefined, after('stash', 'Changes stashed.'))}
              >
                Stash
              </Button>
              <Button
                variant="primary"
                icon={GitCommitHorizontal}
                disabled={busy || !changes.isSuccess}
                loading={spinning('commit')}
                onClick={() => setCommitting(true)}
              >
                Commit
              </Button>
            </>
          )
        }
      >
        {!resolve.isIdle && (
          <AiResolution
            state={resolve.isPending ? 'running' : resolve.isSuccess ? 'done' : aiCancelled ? 'cancelled' : 'error'}
            steps={steps}
            result={resolve.data}
            error={resolve.error}
            left={changes.isSuccess ? files.length : null}
            ready={copy.ready}
          />
        )}
        {changes.isError ? (
          <p className="text-xs text-danger">{errorMessage(changes.error)}</p>
        ) : changes.data ? (
          <DiffView diff={changes.data} className="h-[60vh]" />
        ) : (
          <Skeleton className="h-[60vh]" />
        )}
      </Overlay>

      <Dialog
        open={committing}
        onClose={() => setCommitting(false)}
        title="Commit changes"
        description={`${files.length} file${files.length === 1 ? '' : 's'}, committed to ${branch}.`}
        footer={
          <>
            <Button variant="ghost" onClick={() => setCommitting(false)}>
              Cancel
            </Button>
            <Button variant="primary" icon={GitCommitHorizontal} disabled={!message.trim()} onClick={commit}>
              Commit
            </Button>
          </>
        }
      >
        <TextField
          label="Commit message"
          value={message}
          onChange={setMessage}
          autoFocus
          onKeyDown={(e) => e.key === 'Enter' && commit()}
        />
      </Dialog>

      <Dialog
        open={discarding}
        onClose={() => setDiscarding(false)}
        title="Discard changes?"
        description={`${files.length} file${files.length === 1 ? '' : 's'} go back to the last commit on ${branch}${action === 'start' ? ', and new files are deleted' : ''}. This can’t be undone.`}
        footer={
          <>
            <Button variant="ghost" onClick={() => setDiscarding(false)}>
              Keep them
            </Button>
            <Button
              variant="danger"
              icon={Undo2}
              onClick={() => {
                setDiscarding(false)
                clear.discard.mutate(undefined, after('discard', 'Changes discarded.'))
              }}
            >
              Discard
            </Button>
          </>
        }
      />
    </>
  )
}

/**
 * The AI resolution in the resolver: its steps while it runs; then what it
 * did (its summary, the commits it made, whether it stashed) and whether the
 * folder is clean now. `left`: files still uncommitted (null: not known yet).
 */
function AiResolution({
  state,
  steps,
  result,
  error,
  left,
  ready,
}: {
  state: 'running' | 'done' | 'cancelled' | 'error'
  steps: string[]
  result: MainResolution | undefined
  error: unknown
  left: number | null
  /** What a clean folder is ready to do: merge, revert, start. */
  ready: string
}) {
  return (
    <section aria-label="AI resolution" className="flex flex-col gap-2 border border-line bg-raised/40 px-3 py-2.5">
      {state === 'running' && (
        <>
          <p role="status" className="flex items-center gap-2 text-sm text-fg-secondary">
            <LoaderCircle size={14} strokeWidth={1.75} className="animate-spin text-fg-faint" aria-hidden="true" />
            Committing or stashing the changes…
          </p>
          {steps.length > 0 && (
            <ol aria-label="Steps" className="flex flex-col gap-0.5 font-mono text-[11px] text-fg-faint">
              {steps.slice(-5).map((step, i) => (
                <li key={i} className="truncate">
                  {step}
                </li>
              ))}
            </ol>
          )}
        </>
      )}
      {state === 'done' && result && (
        <>
          <Markdown>{result.summary}</Markdown>
          {result.commits.length > 0 && (
            <ul aria-label="Commits" className="flex flex-col gap-0.5 text-xs text-fg-secondary">
              {result.commits.map((c) => (
                <li key={c.sha} className="flex min-w-0 gap-2">
                  <span className="font-mono text-fg-faint">{c.sha.slice(0, 7)}</span>
                  <span className="truncate">{c.subject}</span>
                </li>
              ))}
            </ul>
          )}
          {result.stashed && <p className="text-xs text-fg-muted">Some changes are on the stash.</p>}
        </>
      )}
      {state === 'cancelled' && <p className="text-sm text-fg-secondary">Cancelled. Anything it committed or stashed stays.</p>}
      {state === 'error' && <p className="text-sm text-danger">{errorMessage(error)}</p>}
      {state !== 'running' && left !== null && (
        <p className={left === 0 ? 'text-xs text-accent' : 'text-xs text-warn'}>
          {left === 0 ? `Clean. Ready to ${ready}.` : `Still uncommitted: ${left} file${left === 1 ? '' : 's'}.`}
        </p>
      )}
    </section>
  )
}
