import { useState } from 'react'
import { ChevronRight, Pencil, Trash2, Undo2 } from 'lucide-react'
import { useParams, useSearchParams } from 'react-router'
import { errorMessage } from '../api/client'
import { useBatches, useCards, useDeleteBatch, useRemoveFromBatch } from '../api/queries'
import type { Batch, Card } from '../bindings'
import { ContextMenu, menuPoint } from '../components/ui/ContextMenu'
import type { ContextMenuPoint } from '../components/ui/ContextMenu'
import { Button } from '../components/ui/Button'
import { Dialog } from '../components/ui/Dialog'
import { IconButton } from '../components/ui/IconButton'
import { Skeleton } from '../components/ui/Loading'
import { useToast } from '../components/ui/Toast'
import { BATCH, formatDay } from '../domain'
import { cx } from '../lib/cx'
import { BatchForm } from './BatchForm'
import type { BatchFormFor } from './BatchForm'
import { CardEditor } from './CardEditor'
import { Page, PageHeader } from './Page'

/**
 * Finished cards, grouped and off the board: newest batch first. Batched
 * cards are still Done; deleting a batch or taking a card out puts it back
 * in the Done column.
 */
export function BatchesPage() {
  const { projectId = '' } = useParams()
  const batches = useBatches(projectId)
  const cards = useCards(projectId)
  const remove = useDeleteBatch(projectId)
  const unbatch = useRemoveFromBatch(projectId)
  const toast = useToast()
  const [expanded, setExpanded] = useState<Set<string>>(new Set())
  const [editing, setEditing] = useState<BatchFormFor | null>(null)
  const [deleting, setDeleting] = useState<Batch | null>(null)
  // The batch whose right click menu is open, and where.
  const [menu, setMenu] = useState<{ id: string; at: ContextMenuPoint } | null>(null)
  // The open card lives in the URL (`?card=…`), as on the board.
  const [params, setParams] = useSearchParams()

  const list = batches.data ?? []
  const allCards = cards.data ?? []
  const openCard = allCards.find((c) => c.id === params.get('card')) ?? null
  const onError = (e: unknown) => toast.error(errorMessage(e))
  // Gone (deleted elsewhere) while its menu was open: the menu goes too.
  const menuBatch = menu ? list.find((b) => b.id === menu.id) : undefined

  function toggle(id: string) {
    setExpanded((s) => {
      const next = new Set(s)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  function takeOut(card: Card) {
    unbatch.mutate([card.id], { onSuccess: () => toast.show(`${card.code} is back in Done.`), onError })
  }

  return (
    <Page>
      <PageHeader
        title={BATCH.Many}
        description="Finished cards, grouped and off the board. They still count as done."
      />

      {batches.isPending ? (
        <div className="flex flex-col gap-2">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-16" />
          ))}
        </div>
      ) : list.length === 0 ? (
        <div className="border border-dashed border-line px-6 py-12 text-center">
          <p className="text-sm text-fg-muted">
            No {BATCH.many} yet. Use {BATCH.One} these on the board’s Done column.
          </p>
        </div>
      ) : (
        <ol aria-label={BATCH.Many} className="flex flex-col gap-2">
          {list.map((b) => (
            <BatchRow
              key={b.id}
              batch={b}
              cards={cards.isPending ? null : allCards.filter((c) => c.batchId === b.id).sort((x, y) => x.position - y.position)}
              open={expanded.has(b.id)}
              onToggle={() => toggle(b.id)}
              onOpenCard={(c) => setParams({ card: c.id })}
              onTakeOut={takeOut}
              onEdit={() => setEditing({ kind: 'edit', batch: b })}
              onDelete={() => setDeleting(b)}
              onMenu={(at) => setMenu({ id: b.id, at })}
            />
          ))}
        </ol>
      )}

      <ContextMenu
        at={menuBatch ? menu!.at : null}
        onClose={() => setMenu(null)}
        aria-label={`${BATCH.One} actions`}
        items={
          menuBatch
            ? [
                { label: 'Edit', icon: Pencil, onSelect: () => setEditing({ kind: 'edit', batch: menuBatch }) },
                'separator',
                { label: 'Delete', icon: Trash2, destructive: true, onSelect: () => setDeleting(menuBatch) },
              ]
            : []
        }
      />

      <BatchForm projectId={projectId} of={editing} onClose={() => setEditing(null)} />

      <CardEditor
        projectId={projectId}
        open={openCard !== null}
        card={openCard}
        isNew={false}
        defaultCheckpointId={null}
        onClose={() => setParams({}, { replace: true })}
      />

      <Dialog
        open={deleting !== null}
        onClose={() => setDeleting(null)}
        title={`Delete ${deleting?.name ?? BATCH.one}?`}
        description="Its cards go back to Done."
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

function BatchRow({
  batch: b,
  cards,
  open,
  onToggle,
  onOpenCard,
  onTakeOut,
  onEdit,
  onDelete,
  onMenu,
}: {
  batch: Batch
  /** Its cards; null while they load. */
  cards: Card[] | null
  open: boolean
  onToggle: () => void
  onOpenCard: (card: Card) => void
  onTakeOut: (card: Card) => void
  onEdit: () => void
  onDelete: () => void
  /** Right click (or the menu key): open the row's menu here. */
  onMenu: (at: ContextMenuPoint) => void
}) {
  const count = cards?.length ?? b.cardCount
  const listId = `batch-${b.id}-cards`
  return (
    <li className="border border-line bg-canvas/80">
      <div
        onContextMenu={(e) => {
          e.preventDefault()
          onMenu(menuPoint(e))
        }}
        className="flex items-center gap-3 py-2 pr-3 pl-2"
      >
        <h2 className="min-w-0 flex-1">
          <button
            type="button"
            aria-expanded={open}
            aria-controls={listId}
            onClick={onToggle}
            className="flex w-full min-w-0 items-center gap-2 py-1 text-left"
          >
            <ChevronRight
              size={14}
              strokeWidth={1.75}
              aria-hidden="true"
              className={cx('shrink-0 text-fg-faint transition-transform duration-200', open && 'rotate-90')}
            />
            <span className="min-w-0">
              <span className="block truncate text-sm font-medium text-fg">{b.name}</span>
              {b.notes && <span className="block truncate text-xs font-normal text-fg-muted">{b.notes}</span>}
            </span>
          </button>
        </h2>
        <span className="shrink-0 font-mono text-[11px] text-fg-faint">
          {count} card{count === 1 ? '' : 's'}
        </span>
        <span className="w-24 shrink-0 text-right font-mono text-[11px] text-fg-faint">{formatDay(b.createdAt)}</span>
        <IconButton label={`Edit ${b.name}`} icon={Pencil} variant="bare" size="sm" onClick={onEdit} />
        <IconButton label={`Delete ${b.name}`} icon={Trash2} variant="bare" size="sm" onClick={onDelete} />
      </div>

      {open && (
        <ul id={listId} aria-label={`Cards in ${b.name}`} className="fade-in border-t border-line py-1">
          {cards === null ? (
            <li className="px-3 py-2">
              <Skeleton className="h-5" />
            </li>
          ) : cards.length === 0 ? (
            <li className="px-9 py-2 text-xs text-fg-faint">No cards in it.</li>
          ) : (
            cards.map((c) => (
              <li key={c.id} className="flex items-center gap-2 pr-3 pl-8 transition-colors duration-200 hover:bg-fill">
                <button
                  type="button"
                  onClick={() => onOpenCard(c)}
                  className="flex min-w-0 flex-1 items-center gap-3 py-1.5 text-left"
                >
                  <span className="w-16 shrink-0 font-mono text-[11px] text-fg-faint">{c.code}</span>
                  <span className="truncate text-sm text-fg-secondary">{c.title}</span>
                </button>
                <IconButton
                  label={`Take ${c.code} out`}
                  icon={Undo2}
                  variant="bare"
                  size="sm"
                  onClick={() => onTakeOut(c)}
                />
              </li>
            ))
          )}
        </ul>
      )}
    </li>
  )
}
