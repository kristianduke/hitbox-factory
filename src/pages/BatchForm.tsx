import { useState } from 'react'
import { errorMessage } from '../api/client'
import { useAddToBatch, useBatches, useCreateBatch, useUpdateBatch } from '../api/queries'
import type { Batch } from '../bindings'
import { Checkbox } from '../components/ui/Checkbox'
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
      /** Let the person tick which of these go in; all start ticked. */
      choose?: { id: string; code: string; title: string }[]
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
  const choose = of.kind === 'cards' ? of.choose : undefined
  const [ticked, setTicked] = useState(() => new Set(choose?.map((c) => c.id)))
  const cardIds = of.kind === 'cards' ? (choose ? choose.filter((c) => ticked.has(c.id)).map((c) => c.id) : of.cardIds) : []
  const naming = editing !== null || target === NEW
  const pending = create.isPending || add.isPending || update.isPending
  const error = create.error ?? add.error ?? update.error

  function submit() {
    if (naming && !name.trim()) return
    if (of.kind === 'cards' && cardIds.length === 0) return
    if (of.kind === 'edit') {
      update.mutate({ id: of.batch.id, patch: { name, notes } }, { onSuccess: onClose })
      return
    }
    const n = cardIds.length
    const done = (b: Batch) => {
      toast.success(`${n} card${n === 1 ? '' : 's'} moved to ${b.name}.`)
      onClose()
    }
    if (target === NEW) create.mutate({ name, notes, cardIds }, { onSuccess: done })
    else add.mutate({ id: target, cardIds }, { onSuccess: done })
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
          <Button variant="primary" onClick={submit} loading={pending} disabled={(naming && !name.trim()) || (of.kind === 'cards' && cardIds.length === 0)}>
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
      {choose && (
        <div className="flex flex-col gap-1">
          <div className="flex items-center justify-between">
            <span className="text-xs text-fg-faint">
              {ticked.size} / {choose.length} selected
            </span>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => setTicked(ticked.size === choose.length ? new Set() : new Set(choose.map((c) => c.id)))}
            >
              {ticked.size === choose.length ? 'Select none' : 'Select all'}
            </Button>
          </div>
          <ul aria-label="Cards" className="flex max-h-60 flex-col overflow-y-auto border border-line">
            {choose.map((c) => (
              <li key={c.id} className="px-2 py-1 transition-colors hover:bg-fill">
                <Checkbox
                  checked={ticked.has(c.id)}
                  onChange={(on) =>
                    setTicked((t) => {
                      const next = new Set(t)
                      if (on) next.add(c.id)
                      else next.delete(c.id)
                      return next
                    })
                  }
                  label={
                    <span className="flex min-w-0 gap-2">
                      <span className="shrink-0 font-mono text-xs text-fg-faint">{c.code}</span>
                      <span className="truncate">{c.title}</span>
                    </span>
                  }
                  className="w-full"
                />
              </li>
            ))}
          </ul>
        </div>
      )}
      {error && <p className="text-xs text-danger">{errorMessage(error)}</p>}
    </Overlay>
  )
}
