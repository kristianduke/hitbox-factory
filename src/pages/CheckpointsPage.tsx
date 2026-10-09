import { useState } from 'react'
import { closestCenter, DndContext, KeyboardSensor, PointerSensor, useSensor, useSensors } from '@dnd-kit/core'
import { arrayMove, SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { CheckCircle2, GripVertical, Pencil, Plus, Trash2 } from 'lucide-react'
import { useParams } from 'react-router'
import { errorMessage } from '../api/client'
import {
  useCards,
  useCheckpoints,
  useCreateCheckpoint,
  useDeleteCheckpoint,
  useReorderCheckpoints,
  useUpdateCheckpoint,
} from '../api/queries'
import type { Card, Checkpoint } from '../bindings'
import { Badge } from '../components/ui/Badge'
import { Button } from '../components/ui/Button'
import { Checkbox } from '../components/ui/Checkbox'
import { ContextMenu, menuPoint } from '../components/ui/ContextMenu'
import type { ContextMenuPoint } from '../components/ui/ContextMenu'
import { Dialog } from '../components/ui/Dialog'
import { IconButton } from '../components/ui/IconButton'
import { Skeleton } from '../components/ui/Loading'
import { Overlay } from '../components/ui/Overlay'
import { Select } from '../components/ui/Select'
import { SelectField } from '../components/ui/SelectField'
import { TextAreaField } from '../components/ui/TextAreaField'
import { TextField } from '../components/ui/TextField'
import { useToast } from '../components/ui/Toast'
import { checkpointProgress, gateFor, trackColour, tracksOf } from '../domain'
import type { Track } from '../domain'
import { Page, PageHeader } from './Page'

/**
 * Checkpoints in priority order. Each one can wait for an earlier checkpoint;
 * checkpoints that wait for nothing start their own track, and tracks run in
 * parallel. Drag to reprioritise, priority decides which ready card starts
 * first when agents are free.
 */
export function CheckpointsPage() {
  const { projectId = '' } = useParams()
  const checkpoints = useCheckpoints(projectId)
  const cards = useCards(projectId)
  const reorder = useReorderCheckpoints(projectId)
  const update = useUpdateCheckpoint(projectId)
  const remove = useDeleteCheckpoint(projectId)
  const toast = useToast()
  const [editing, setEditing] = useState<Checkpoint | 'new' | null>(null)
  const [deleting, setDeleting] = useState<Checkpoint | null>(null)
  // The checkpoint whose right click menu is open, and where.
  const [menu, setMenu] = useState<{ id: string; at: ContextMenuPoint } | null>(null)

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  )

  const list = checkpoints.data ?? []
  const allCards = cards.data ?? []
  const tracks = tracksOf(list)
  const onError = (e: unknown) => toast.error(errorMessage(e))
  // Gone (deleted elsewhere) while its menu was open: the menu goes too.
  const menuCheckpoint = menu ? list.find((c) => c.id === menu.id) : undefined

  return (
    <Page>
      <PageHeader
        title="Checkpoints"
        description="Milestones that gate work. Linked checkpoints wait for the one before; unlinked ones run as parallel tracks."
        actions={
          <Button variant="primary" icon={Plus} onClick={() => setEditing('new')}>
            New checkpoint
          </Button>
        }
      />

      {checkpoints.isPending ? (
        <div className="flex flex-col gap-2">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-20" />
          ))}
        </div>
      ) : list.length === 0 ? (
        <div className="border border-dashed border-line px-6 py-12 text-center">
          <p className="text-sm text-fg-muted">No checkpoints yet. Cards without one can start any time.</p>
          <Button className="mt-4" icon={Plus} onClick={() => setEditing('new')}>
            Add the first checkpoint
          </Button>
        </div>
      ) : (
        <>
          <div className="mb-2 flex items-center justify-between px-1 text-[10px] font-medium uppercase tracking-wider text-fg-faint">
            <span>Priority</span>
            <span>Waits for</span>
          </div>
          <DndContext
            sensors={sensors}
            collisionDetection={closestCenter}
            onDragStart={() => setMenu(null)}
            onDragEnd={({ active, over }) => {
              if (!over || active.id === over.id) return
              const from = list.findIndex((c) => c.id === active.id)
              const to = list.findIndex((c) => c.id === over.id)
              reorder.mutate(arrayMove(list, from, to).map((c) => c.id), { onError })
            }}
          >
            <SortableContext items={list.map((c) => c.id)} strategy={verticalListSortingStrategy}>
              <ol className="flex flex-col gap-2">
                {list.map((cp, i) => (
                  <CheckpointRow
                    key={cp.id}
                    checkpoint={cp}
                    rank={i + 1}
                    track={tracks.get(cp.id)!}
                    all={list}
                    cards={allCards}
                    onLink={(after) => update.mutate({ id: cp.id, patch: { afterCheckpointId: after || null } }, { onError })}
                    onOverride={(v) => update.mutate({ id: cp.id, patch: { completedOverride: v } }, { onError })}
                    onEdit={() => setEditing(cp)}
                    onDelete={() => setDeleting(cp)}
                    onMenu={(at) => setMenu({ id: cp.id, at })}
                  />
                ))}
              </ol>
            </SortableContext>
          </DndContext>
        </>
      )}

      <ContextMenu
        at={menuCheckpoint ? menu!.at : null}
        onClose={() => setMenu(null)}
        aria-label="Checkpoint actions"
        items={
          menuCheckpoint
            ? [
                { label: 'Edit', icon: Pencil, onSelect: () => setEditing(menuCheckpoint) },
                'separator',
                { label: 'Delete', icon: Trash2, destructive: true, onSelect: () => setDeleting(menuCheckpoint) },
              ]
            : []
        }
      />

      <CheckpointForm
        projectId={projectId}
        editing={editing}
        all={list}
        onClose={() => setEditing(null)}
      />

      <Dialog
        open={deleting !== null}
        onClose={() => setDeleting(null)}
        title={`Delete ${deleting?.name ?? 'checkpoint'}?`}
        description="Its cards keep their work but lose the checkpoint."
        footer={
          <>
            <Button variant="ghost" onClick={() => setDeleting(null)}>
              Cancel
            </Button>
            <Button
              variant="danger"
              icon={Trash2}
              onClick={() => {
                if (deleting) remove.mutate(deleting.id, { onError })
                setDeleting(null)
              }}
            >
              Delete
            </Button>
          </>
        }
      />
    </Page>
  )
}

function CheckpointRow({
  checkpoint: cp,
  rank,
  track,
  all,
  cards,
  onLink,
  onOverride,
  onEdit,
  onDelete,
  onMenu,
}: {
  checkpoint: Checkpoint
  rank: number
  track: Track
  all: Checkpoint[]
  cards: Card[]
  onLink: (afterId: string) => void
  onOverride: (complete: boolean) => void
  onEdit: () => void
  onDelete: () => void
  /** Right click (or the menu key): open the row's menu here. */
  onMenu: (at: ContextMenuPoint) => void
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: cp.id })
  const progress = checkpointProgress(cp, cards)
  const gate = gateFor(cp.id, all, cards)
  const colour = trackColour(track.index)
  const isHead = track.id === cp.id

  const linkOptions = [
    { value: '', label: 'Nothing (own track)', description: 'Runs in parallel with other tracks' },
    ...all
      .filter((c) => c.id !== cp.id)
      .map((c) => ({ value: c.id, label: c.name })),
  ]

  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      onContextMenu={(e) => {
        // Not from the waits-for list: it's portalled, but its events still bubble here.
        if (!e.currentTarget.contains(e.target as Node)) return
        e.preventDefault()
        onMenu(menuPoint(e))
      }}
      className={`relative flex items-center gap-3 border border-line bg-canvas/80 py-3 pr-3 pl-1 ${isDragging ? 'z-10 opacity-80 shadow-lg shadow-black/40' : ''}`}
    >
      <span aria-hidden="true" className="absolute inset-y-0 left-0 w-0.5" style={{ background: colour }} />
      <button
        type="button"
        aria-label={`Reorder ${cp.name}`}
        className="flex h-8 w-6 shrink-0 cursor-grab items-center justify-center text-fg-dim hover:text-fg-muted"
        {...attributes}
        {...listeners}
      >
        <GripVertical size={14} strokeWidth={1.75} />
      </button>
      <span className="w-6 shrink-0 font-mono text-xs text-fg-faint">{rank}</span>

      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="truncate text-sm font-medium text-fg">{cp.name}</h2>
          {progress.complete ? (
            <Badge tone="accent" icon={CheckCircle2}>
              Complete
            </Badge>
          ) : !gate.open ? (
            <Badge tone="warn">Waiting on {gate.waitingOn.name}</Badge>
          ) : null}
          <span className="text-[11px] text-fg-faint">
            {isHead ? 'Starts a track' : `${track.name} track`}
          </span>
        </div>
        {cp.description && <p className="mt-0.5 line-clamp-1 text-xs text-fg-muted">{cp.description}</p>}
        <div className="mt-2 flex items-center gap-2">
          <span aria-hidden="true" className="h-1 w-32 bg-fill">
            <span
              className="block h-full transition-[width] duration-300"
              style={{
                width: progress.total ? `${(progress.done / progress.total) * 100}%` : '0%',
                background: colour,
              }}
            />
          </span>
          <span className="font-mono text-[11px] text-fg-faint">
            {progress.done} / {progress.total} cards
          </span>
          <Checkbox
            checked={cp.completedOverride}
            onChange={onOverride}
            label={<span className="text-[11px]">Mark complete</span>}
            className="ml-2"
          />
        </div>
      </div>

      <div className="w-56 shrink-0">
        <Select
          value={cp.afterCheckpointId ?? ''}
          onChange={onLink}
          options={linkOptions}
          aria-label={`${cp.name} waits for`}
        />
      </div>
      <IconButton label={`Edit ${cp.name}`} icon={Pencil} variant="bare" size="sm" onClick={onEdit} />
      <IconButton label={`Delete ${cp.name}`} icon={Trash2} variant="bare" size="sm" onClick={onDelete} />
    </li>
  )
}

function CheckpointForm({
  projectId,
  editing,
  all,
  onClose,
}: {
  projectId: string
  editing: Checkpoint | 'new' | null
  all: Checkpoint[]
  onClose: () => void
}) {
  if (editing === null) return null
  return <Form key={editing === 'new' ? 'new' : editing.id} projectId={projectId} editing={editing} all={all} onClose={onClose} />
}

function Form({
  projectId,
  editing,
  all,
  onClose,
}: {
  projectId: string
  editing: Checkpoint | 'new'
  all: Checkpoint[]
  onClose: () => void
}) {
  const isNew = editing === 'new'
  const create = useCreateCheckpoint(projectId)
  const update = useUpdateCheckpoint(projectId)
  const [name, setName] = useState(isNew ? '' : editing.name)
  const [description, setDescription] = useState(isNew ? '' : editing.description)
  // New checkpoints follow the last one by default: most projects are one sequence.
  const [after, setAfter] = useState(isNew ? (all[all.length - 1]?.id ?? '') : (editing.afterCheckpointId ?? ''))
  const pending = create.isPending || update.isPending
  const error = create.error ?? update.error

  function submit() {
    if (!name.trim()) return
    const done = { onSuccess: onClose }
    if (isNew) create.mutate({ name, description, afterCheckpointId: after || null }, done)
    else update.mutate({ id: editing.id, patch: { name, description, afterCheckpointId: after || null } }, done)
  }

  return (
    <Overlay
      open
      onClose={onClose}
      title={isNew ? 'New checkpoint' : `Edit ${editing.name}`}
      size="sm"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" onClick={submit} loading={pending} disabled={!name.trim()}>
            {isNew ? 'Create' : 'Save'}
          </Button>
        </>
      }
    >
      <TextField
        label="Name"
        value={name}
        onChange={setName}
        autoFocus
        placeholder="e.g. Core movement"
        onKeyDown={(e) => e.key === 'Enter' && submit()}
      />
      <TextAreaField
        label="Description"
        value={description}
        onChange={setDescription}
        rows={3}
        placeholder="What exists once this is complete"
      />
      <SelectField
        label="Waits for"
        value={after}
        onChange={setAfter}
        options={[
          { value: '', label: 'Nothing (new track)' },
          ...all.filter((c) => isNew || c.id !== editing.id).map((c) => ({ value: c.id, label: c.name })),
        ]}
        hint="Its cards can't start until that checkpoint is complete."
      />
      {error && <p className="text-xs text-danger">{errorMessage(error)}</p>}
    </Overlay>
  )
}
