import { useState } from 'react'
import { errorMessage } from '../api/client'
import { useAddToBatch, useBatches, useCreateBatch, useUpdateBatch } from '../api/queries'
import type { Batch } from '../bindings'
import { Button } from '../components/ui/Button'
import { Overlay } from '../components/ui/Overlay'
import { SelectField } from '../components/ui/SelectField'
import { TextAreaField } from '../components/ui/TextAreaField'
import { TextField } from '../components/ui/TextField'
import { useToast } from '../components/ui/Toast'
import { BATCH, defaultBatchName } from '../domain'

/** What the form is for: putting Done cards in a batch, or editing one. */
export type BatchFormFor =
  | {
      kind: 'cards'
      cardIds: string[]
      title: string
      /** Offer existing batches too, not only a new one. */
      pick: boolean
    }
  | { kind: 'edit'; batch: Batch }

const NEW = ''

/** Name a new batch (and fill it), add cards to an existing one, or rename one. */
export function BatchForm({
  projectId,
  of,
  onClose,
}: {
  projectId: string
  of: BatchFormFor | null
  onClose: () => void
}) {
  if (of === null) return null
  return <Form projectId={projectId} of={of} onClose={onClose} />
}

function Form({ projectId, of, onClose }: { projectId: string; of: BatchFormFor; onClose: () => void }) {
  const batches = useBatches(projectId)
  const create = useCreateBatch(projectId)
  const add = useAddToBatch(projectId)
  const update = useUpdateBatch(projectId)
  const toast = useToast()
  const editing = of.kind === 'edit' ? of.batch : null
  const existing = of.kind === 'cards' && of.pick ? (batches.data ?? []) : []
  // A straggler most likely joins the latest batch.
  const [target, setTarget] = useState(existing[0]?.id ?? NEW)
  const [name, setName] = useState(editing ? editing.name : defaultBatchName())
  const [notes, setNotes] = useState(editing ? editing.notes : '')
  const naming = editing !== null || target === NEW
  const pending = create.isPending || add.isPending || update.isPending
  const error = create.error ?? add.error ?? update.error

  function submit() {
    if (naming && !name.trim()) return
    if (of.kind === 'edit') {
      update.mutate({ id: of.batch.id, patch: { name, notes } }, { onSuccess: onClose })
      return
    }
    const n = of.cardIds.length
    const done = (b: Batch) => {
      toast.success(`${n} card${n === 1 ? '' : 's'} moved to ${b.name}.`)
      onClose()
    }
    if (target === NEW) create.mutate({ name, notes, cardIds: of.cardIds }, { onSuccess: done })
    else add.mutate({ id: target, cardIds: of.cardIds }, { onSuccess: done })
  }

  return (
    <Overlay
      open
      onClose={onClose}
      title={editing ? `Edit ${editing.name}` : of.kind === 'cards' ? of.title : ''}
      size="sm"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" onClick={submit} loading={pending} disabled={naming && !name.trim()}>
            {editing ? 'Save' : naming ? 'Create' : 'Add'}
          </Button>
        </>
      }
    >
      {existing.length > 0 && (
        <SelectField
          label={BATCH.One}
          value={target}
          onChange={setTarget}
          options={[
            { value: NEW, label: `New ${BATCH.one}` },
            ...existing.map((b) => ({
              value: b.id,
              label: b.name,
              description: `${b.cardCount} card${b.cardCount === 1 ? '' : 's'}`,
            })),
          ]}
        />
      )}
      {naming && (
        <>
          <TextField
            label="Name"
            value={name}
            onChange={setName}
            autoFocus
            onKeyDown={(e) => e.key === 'Enter' && submit()}
          />
          <TextAreaField
            label="Notes"
            value={notes}
            onChange={setNotes}
            rows={3}
            placeholder="Optional: what went in, or where it went"
          />
        </>
      )}
      {error && <p className="text-xs text-danger">{errorMessage(error)}</p>}
    </Overlay>
  )
}
