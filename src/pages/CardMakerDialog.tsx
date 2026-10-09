import { useRef, useState } from 'react'
import { ListChecks, Sparkles } from 'lucide-react'
import { errorMessage } from '../api/client'
import { useCancelCardDraft, useCreateCards, useDraftCards } from '../api/queries'
import type { Card, CardDrafts, DraftCard, NewCard } from '../bindings'
import { Badge } from '../components/ui/Badge'
import { Button } from '../components/ui/Button'
import { Overlay, OverlaySection } from '../components/ui/Overlay'
import { TextAreaField } from '../components/ui/TextAreaField'
import { kindOf, modelLabel, priorityOf } from '../domain'
import { cx } from '../lib/cx'

/**
 * The Card Maker: describe a card in a sentence or two and an agent writes it
 * out. When it thinks the request is really several pieces of work, it offers
 * a split; you pick one card or the split (or neither).
 */
export function CardMakerDialog({
  projectId,
  open,
  checkpointId,
  request = '',
  onClose,
  onCreated,
}: {
  projectId: string
  open: boolean
  /** New cards go in this checkpoint. */
  checkpointId: string | null
  /** The request box's starting text. */
  request?: string
  onClose: () => void
  onCreated: (cards: Card[]) => void
}) {
  if (!open) return null
  return (
    <Maker projectId={projectId} checkpointId={checkpointId} initialRequest={request} onClose={onClose} onCreated={onCreated} />
  )
}

function Maker({
  projectId,
  checkpointId,
  initialRequest,
  onClose,
  onCreated,
}: {
  projectId: string
  checkpointId: string | null
  initialRequest: string
  onClose: () => void
  onCreated: (cards: Card[]) => void
}) {
  const draft = useDraftCards(projectId)
  const cancel = useCancelCardDraft()
  const create = useCreateCards(projectId)
  const [request, setRequest] = useState(initialRequest)
  // A split to choose from; one card needs no choosing.
  const [offer, setOffer] = useState<CardDrafts | null>(null)
  const requestId = useRef<string | null>(null)

  function save(drafts: DraftCard[]) {
    create.mutate(
      drafts.map((d) => toNewCard(d, checkpointId)),
      { onSuccess: onCreated },
    )
  }

  function write() {
    if (!request.trim() || draft.isPending) return
    const id = crypto.randomUUID()
    requestId.current = id
    draft.mutate(
      { request, checkpointId, requestId: id },
      {
        onSuccess: (drafts) => {
          // Closed (and cancelled) while it was writing.
          if (requestId.current !== id) return
          if (drafts.split.length > 0) setOffer(drafts)
          else save([drafts.card])
        },
      },
    )
  }

  function close() {
    if (draft.isPending && requestId.current) cancel.mutate(requestId.current)
    requestId.current = null
    onClose()
  }

  const busy = draft.isPending || create.isPending
  const error = create.isError ? create.error : draft.isError ? draft.error : null

  return (
    <Overlay
      open
      onClose={close}
      title="Card Maker"
      description={offer ? (offer.splitReason ?? 'This looks like several pieces of work.') : undefined}
      size="sm"
      dismissible={!create.isPending}
      footer={
        <>
          <Button variant="ghost" onClick={close} disabled={create.isPending}>
            Cancel
          </Button>
          {offer ? (
            <>
              <Button loading={create.isPending && create.variables?.length === 1} disabled={create.isPending} onClick={() => save([offer.card])}>
                One card
              </Button>
              <Button
                variant="primary"
                icon={ListChecks}
                loading={create.isPending && (create.variables?.length ?? 0) > 1}
                disabled={create.isPending}
                onClick={() => save(offer.split)}
              >
                Split into {offer.split.length}
              </Button>
            </>
          ) : (
            <Button variant="primary" icon={Sparkles} loading={busy} disabled={!request.trim()} onClick={write}>
              {draft.isPending ? 'Writing…' : 'Write card'}
            </Button>
          )}
        </>
      }
    >
      {offer ? (
        <>
          <OverlaySection title="One card">
            <DraftRow draft={offer.card} />
          </OverlaySection>
          <OverlaySection title={`Split into ${offer.split.length}`}>
            <ol className="flex flex-col gap-2">
              {offer.split.map((d, i) => (
                <li key={i}>
                  <DraftRow draft={d} index={i + 1} />
                </li>
              ))}
            </ol>
          </OverlaySection>
        </>
      ) : (
        <TextAreaField
          label="What should the card do?"
          value={request}
          onChange={setRequest}
          rows={4}
          autoFocus
          disabled={draft.isPending}
          placeholder="Pause the game on Escape, with Resume, Settings and Quit."
          hint={draft.isPending ? 'Reading the project and writing the card.' : 'Ctrl+Enter to write it.'}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
              e.preventDefault()
              write()
            }
          }}
        />
      )}
      {error && <p className="text-xs text-danger">{errorMessage(error)}</p>}
    </Overlay>
  )
}

/** A drafted card at a glance: kind, title, the start of its prompt. */
function DraftRow({ draft, index }: { draft: DraftCard; index?: number }) {
  const kind = kindOf(draft.kind)
  const priority = priorityOf(draft.priority)
  const firstLine = draft.prompt.split('\n').find((l) => l.trim())
  return (
    <div className="flex flex-col gap-1 border border-line bg-raised/40 px-3 py-2">
      <div className="flex items-center gap-2">
        {index !== undefined && <span className="font-mono text-[11px] text-fg-faint">{index}.</span>}
        <span className="min-w-0 flex-1 truncate text-sm text-fg">{draft.title}</span>
        <Badge tone={kind.tone}>{kind.label}</Badge>
      </div>
      {firstLine && <p className="line-clamp-2 text-xs text-fg-muted">{firstLine}</p>}
      <p className="flex items-center gap-2 text-[11px] text-fg-faint">
        <span className={cx('flex items-center gap-0.5', priority.colour)}>
          <priority.icon size={11} strokeWidth={2} aria-hidden="true" />
          {priority.label}
        </span>
        {draft.model && <span className="font-mono">{modelLabel(draft.model)}</span>}
        {draft.acceptance.length > 0 && (
          <span>
            {draft.acceptance.length} criteri{draft.acceptance.length === 1 ? 'on' : 'a'}
          </span>
        )}
      </p>
    </div>
  )
}

function toNewCard(d: DraftCard, checkpointId: string | null): NewCard {
  return {
    title: d.title,
    kind: d.kind,
    priority: d.priority,
    model: d.model,
    prompt: d.prompt,
    details: d.details,
    acceptance: d.acceptance.map((text) => ({ id: crypto.randomUUID(), text, done: false })),
    tags: d.tags.map((label) => ({ label, tone: null })),
    checkpointId,
  }
}
