import { useRef, useState } from 'react'
import { Sparkles } from 'lucide-react'
import { errorMessage } from '../api/client'
import { useCancelProfileDraft, useDraftRunProfile } from '../api/profiles'
import type { RunProfileInput } from '../bindings'
import { Button } from '../components/ui/Button'
import { Overlay } from '../components/ui/Overlay'
import { TextField } from '../components/ui/TextField'
import { useToast } from '../components/ui/Toast'

/**
 * The Profile Maker: an agent reads the repository and drafts a run profile,
 * from a short hint or none. The draft goes to `onDrafted`, which opens it in
 * the profile editor; nothing is saved here.
 */
export function ProfileMakerDialog({
  projectId,
  open,
  onClose,
  onDrafted,
}: {
  projectId: string
  open: boolean
  onClose: () => void
  onDrafted: (draft: RunProfileInput) => void
}) {
  if (!open) return null
  return <Maker projectId={projectId} onClose={onClose} onDrafted={onDrafted} />
}

function Maker({
  projectId,
  onClose,
  onDrafted,
}: {
  projectId: string
  onClose: () => void
  onDrafted: (draft: RunProfileInput) => void
}) {
  const draft = useDraftRunProfile(projectId)
  const cancel = useCancelProfileDraft()
  const toast = useToast()
  const [hint, setHint] = useState('')
  const requestId = useRef<string | null>(null)

  function write() {
    if (draft.isPending) return
    const id = crypto.randomUUID()
    requestId.current = id
    draft.mutate(
      { hint, requestId: id },
      {
        onSuccess: (d) => {
          // Closed (and cancelled) while it was drafting.
          if (requestId.current !== id) return
          onDrafted(d)
        },
        onError: (e) => {
          if (requestId.current !== id) return
          toast.error(`Couldn’t draft a profile: ${errorMessage(e)}`)
        },
      },
    )
  }

  function close() {
    if (draft.isPending && requestId.current) cancel.mutate(requestId.current)
    requestId.current = null
    onClose()
  }

  return (
    <Overlay
      open
      onClose={close}
      title="Profile Maker"
      description="An agent reads the repository and drafts a run profile for you to check."
      size="sm"
      footer={
        <>
          <Button variant="ghost" onClick={close}>
            Cancel
          </Button>
          <Button variant="primary" icon={Sparkles} loading={draft.isPending} onClick={write}>
            {draft.isPending ? 'Drafting…' : 'Draft profile'}
          </Button>
        </>
      }
    >
      <form
        onSubmit={(e) => {
          e.preventDefault()
          write()
        }}
      >
        <TextField
          label="What should it run?"
          value={hint}
          onChange={setHint}
          autoFocus
          disabled={draft.isPending}
          placeholder="The dev server"
          hint={draft.isPending ? 'Reading the repository.' : 'Optional. Leave it empty for the most likely one.'}
        />
      </form>
    </Overlay>
  )
}
