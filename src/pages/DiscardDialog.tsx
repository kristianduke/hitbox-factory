import { Eraser } from 'lucide-react'
import { errorMessage } from '../api/client'
import { useRunActions } from '../api/runs'
import type { Card } from '../bindings'
import { Button } from '../components/ui/Button'
import { Dialog } from '../components/ui/Dialog'
import { useToast } from '../components/ui/Toast'

/**
 * Confirm discarding a started card's work: its agent stops, its changes and
 * branch are deleted, and the card goes back to Backlog to start fresh. Its
 * prompt, attachments and run history stay.
 */
export function DiscardDialog({
  projectId,
  card,
  onClose,
}: {
  projectId: string
  /** The card to discard; null: closed. */
  card: Card | null
  onClose: () => void
}) {
  const { discard } = useRunActions(projectId)
  const toast = useToast()

  function go() {
    if (!card) return
    discard.mutate(card.id, {
      onSuccess: () => toast.show(`${card.code} discarded. Back in Backlog.`),
      onError: (e) => toast.error(`Couldn’t discard: ${errorMessage(e)}`),
      onSettled: onClose,
    })
  }

  return (
    <Dialog
      open={card !== null}
      onClose={() => !discard.isPending && onClose()}
      title={`Discard ${card?.code ?? 'card'}’s changes?`}
      description="Its changes and branch are deleted and can’t be recovered. The card goes back to Backlog to start fresh."
      footer={
        <>
          <Button variant="ghost" disabled={discard.isPending} onClick={onClose}>
            Cancel
          </Button>
          <Button variant="danger" icon={Eraser} loading={discard.isPending} onClick={go}>
            Discard changes
          </Button>
        </>
      }
    />
  )
}
