import { useState } from 'react'
import { Archive, CheckCheck, GitCommitHorizontal, Undo2 } from 'lucide-react'
import { errorMessage } from '../api/client'
import { useProject } from '../api/queries'
import { isMainDirty, useClearMain, useMainChanges, useRunActions } from '../api/runs'
import type { Card, CardDiff } from '../bindings'
import { DiffView } from '../components/agent/DiffView'
import { Button } from '../components/ui/Button'
import { Dialog } from '../components/ui/Dialog'
import { Skeleton } from '../components/ui/Loading'
import { Overlay } from '../components/ui/Overlay'
import { TextField } from '../components/ui/TextField'
import { useToast } from '../components/ui/Toast'

type Action = 'commit' | 'stash' | 'discard'

/**
 * Approving merges into the project folder, and it has uncommitted changes:
 * show them, let the user commit, stash or discard them, then finish the
 * approve that was blocked. Discarding asks first; nothing is thrown away
 * without a yes.
 */
export function MainChangesDialog({
  projectId,
  card,
  onClose,
}: {
  projectId: string
  /** The card whose approve was blocked; null: closed. */
  card: Card | null
  onClose: () => void
}) {
  if (!card) return null
  return <Resolver projectId={projectId} card={card} onClose={onClose} />
}

function Resolver({ projectId, card, onClose }: { projectId: string; card: Card; onClose: () => void }) {
  const project = useProject(projectId)
  const changes = useMainChanges(projectId)
  const clear = useClearMain(projectId)
  const { approve } = useRunActions(projectId)
  const toast = useToast()
  const [committing, setCommitting] = useState(false)
  const [message, setMessage] = useState('')
  const [discarding, setDiscarding] = useState(false)
  // What was done last, so its button keeps spinning through the approve after it.
  const [last, setLast] = useState<Action | null>(null)

  const base = project.data?.baseBranch ?? 'main'
  const files = changes.data?.files ?? []
  const clean = changes.isSuccess && files.length === 0
  const busy = clear.commit.isPending || clear.stash.isPending || clear.discard.isPending || approve.isPending

  /** The approve that was blocked. Still dirty: show what's left. */
  function retry() {
    approve.mutate(card.id, {
      onSuccess: () => {
        toast.success(`${card.code} approved and merged.`)
        onClose()
      },
      onError: (e) => {
        if (isMainDirty(e)) return void changes.refetch()
        toast.error(`Couldn’t merge: ${errorMessage(e)}`)
        onClose()
      },
    })
  }

  const after = (action: Action, done: string) => {
    setLast(action)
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

  const spinning = (action: Action) => clear[action].isPending || (approve.isPending && last === action)

  return (
    <>
      <Overlay
        open
        onClose={onClose}
        eyebrow={card.code}
        title="Uncommitted changes"
        description={`Merging needs a clean ${base}. Commit, stash or discard these first.`}
        size="xl"
        footer={
          clean ? (
            <Button variant="primary" icon={CheckCheck} loading={approve.isPending} onClick={retry}>
              Approve & merge
            </Button>
          ) : (
            // An AI action (resolve with an agent) goes first here, when there is one.
            <>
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
        description={`${files.length} file${files.length === 1 ? '' : 's'}, committed to ${base}.`}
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
        description={`${files.length} file${files.length === 1 ? '' : 's'} go back to the last commit on ${base}. This can’t be undone.`}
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
