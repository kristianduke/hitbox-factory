import { CheckCheck, MessageSquarePlus, ScanSearch, X } from 'lucide-react'
import { errorMessage } from '../api/client'
import { useCancelCardReview, useCardReview, useReviewCard } from '../api/runs'
import type { Card, CardReview, ReviewFinding } from '../bindings'
import { formatAgo, formatCost } from '../components/agent/format'
import { Button } from '../components/ui/Button'
import { Spinner } from '../components/ui/Loading'
import { OverlaySection } from '../components/ui/Overlay'
import { useToast } from '../components/ui/Toast'
import { modelLabel } from '../domain'

/** Where a finding is: `path:line`, the path alone, or nothing for the change as a whole. */
export function findingPlace(f: ReviewFinding) {
  return f.file ? (f.line ? `${f.file}:${f.line}` : f.file) : ''
}

/** Findings as a list for Request changes. */
export function findingsText(findings: ReviewFinding[]) {
  return findings.map((f) => `- ${findingPlace(f) ? `${findingPlace(f)}: ` : ''}${f.issue}`).join('\n')
}

/**
 * The AI review of a card in Review: an independent agent reads the changes
 * and lists problems. Advice only: approving doesn't wait on it.
 * `onUseFindings` drops the findings into Request changes.
 */
export function AiReviewSection({ card, onUseFindings }: { card: Card; onUseFindings?: (text: string) => void }) {
  const review = useCardReview(card.id)
  const start = useReviewCard()
  const cancel = useCancelCardReview()
  const toast = useToast()
  const latest = review.data ?? null
  const running = start.isPending || latest?.status === 'running'

  function run() {
    start.mutate(card.id, { onError: (e) => toast.error(`Couldn’t review: ${errorMessage(e)}`) })
  }

  return (
    <OverlaySection
      title="AI review"
      actions={
        running ? (
          <Button
            size="sm"
            variant="ghost"
            notch="none"
            icon={X}
            loading={cancel.isPending}
            onClick={() => cancel.mutate(card.id, { onError: (e) => toast.error(errorMessage(e)) })}
          >
            Cancel
          </Button>
        ) : (
          <Button size="sm" variant="ghost" notch="none" icon={ScanSearch} disabled={review.isLoading} onClick={run}>
            {latest ? 'Review again' : 'Run review'}
          </Button>
        )
      }
    >
      {running ? (
        <div className="flex justify-start">
          <Spinner label="Reviewing the changes…" />
        </div>
      ) : latest ? (
        <ReviewResult review={latest} onUseFindings={onUseFindings} />
      ) : (
        <p className="text-xs text-fg-faint">An independent agent checks the changes for problems. Advice only.</p>
      )}
    </OverlaySection>
  )
}

function ReviewResult({ review, onUseFindings }: { review: CardReview; onUseFindings?: (text: string) => void }) {
  const meta = (
    <p className="flex gap-2 text-[11px] text-fg-faint">
      <span className="font-mono">{modelLabel(review.model)}</span>
      <span>{formatAgo(review.startedAt)}</span>
      {review.usage && <span className="font-mono">{formatCost(review.usage.costUsd)}</span>}
    </p>
  )
  if (review.status === 'failed') {
    return (
      <>
        <p className="text-xs text-danger">{review.error ?? 'The review failed.'}</p>
        {meta}
      </>
    )
  }
  if (review.status === 'cancelled') return <p className="text-xs text-fg-faint">Cancelled.</p>
  if (review.findings.length === 0) {
    return (
      <>
        <p className="flex items-center gap-1.5 text-xs text-accent">
          <CheckCheck size={13} strokeWidth={1.75} aria-hidden="true" />
          Nothing found.
        </p>
        {review.summary && <p className="text-xs text-fg-secondary">{review.summary}</p>}
        {meta}
      </>
    )
  }
  return (
    <>
      {review.summary && <p className="text-xs text-fg-secondary">{review.summary}</p>}
      <ul aria-label="Findings" className="flex flex-col border border-line bg-canvas/60">
        {review.findings.map((f, i) => (
          <li key={i} className="flex flex-col gap-0.5 border-b border-line px-3 py-2 last:border-b-0">
            {findingPlace(f) && <span className="truncate font-mono text-[11px] text-fg-faint">{findingPlace(f)}</span>}
            <span className="text-xs text-fg">{f.issue}</span>
          </li>
        ))}
      </ul>
      <div className="flex items-center justify-between gap-3">
        {meta}
        {onUseFindings && (
          <Button
            size="sm"
            variant="ghost"
            notch="none"
            icon={MessageSquarePlus}
            onClick={() => onUseFindings(findingsText(review.findings))}
          >
            Add to request
          </Button>
        )}
      </div>
    </>
  )
}
