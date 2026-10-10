import { Undo2 } from 'lucide-react'
import { errorMessage } from '../api/client'
import { useProject } from '../api/queries'
import { isMainDirty, useRunActions } from '../api/runs'
import type { Card } from '../bindings'
import { Button } from '../components/ui/Button'
import { Dialog } from '../components/ui/Dialog'
import { useToast } from '../components/ui/Toast'

/** Whether a card can be reverted: Done, with a merge to undo. */
export const canRevert = (card: Card) => card.status === 'done' && !!card.mergedCommit

/**
 * Confirm reverting a Done card: a new commit on the base branch undoes its
 * merge, and the card goes back to Backlog. Uncommitted changes in the
 * project folder hand over to the resolver (`onBlocked`), as approving does.
 */
export function RevertDialog({
  projectId,
  card,
  onClose,
  onBlocked,
}: {
  projectId: string
  /** The card to revert; null: closed. */
  card: Card | null
  onClose: () => void
  /** Reverting was blocked by uncommitted changes in the project folder: open the resolver. */
  onBlocked?: (card: Card) => void
}) {
  const project = useProject(projectId)
  const { revert } = useRunActions(projectId)
  const toast = useToast()
  const base = project.data?.baseBranch ?? 'main'

  function go() {
    if (!card) return
    revert.mutate(card.id, {
      onSuccess: () => toast.success(`${card.code} reverted.`),
      onError: (e) =>
        isMainDirty(e) && onBlocked ? onBlocked(card) : toast.error(`Couldn’t revert: ${errorMessage(e)}`),
      onSettled: onClose,
    })
  }

  return (
    <Dialog
      open={card !== null}
      onClose={onClose}
      title={`Revert ${card?.code ?? 'card'}?`}
      description={`Adds a commit to ${base} that undoes its changes. The card goes back to Backlog.`}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="danger" icon={Undo2} loading={revert.isPending} onClick={go}>
            Revert
          </Button>
        </>
      }
    />
  )
}
