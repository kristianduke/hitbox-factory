import { Check, CheckCheck, GitMerge, MessageSquarePlus, ScanSearch, X } from 'lucide-react'
import { errorMessage } from '../api/client'
import { isMainDirty, useAutoReviewCard, useCancelCardReview, useCardReview, useReviewCard } from '../api/runs'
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
 * Auto-review a card, from the AI review section or the card's menu: the
 * review, then Approve & merge when it passes. Says what happened in a toast;
 * uncommitted changes in the project folder call `onBlocked`, as Approve &
 * merge does.
 */
export function useAutoReview(projectId: string, onBlocked?: (card: Card) => void) {
  const toast = useToast()
  return useAutoReviewCard(projectId, {
    onSuccess: ({ review, outcome }, card) => {
      if (outcome === 'merged') toast.success(`${card.code} passed review and merged.`)
      else if (outcome === 'rebasing') toast.show(`${card.code} passed review, but merging conflicted. The agent is rebasing.`)
      else if (review.status === 'failed') toast.error(`${card.code}: ${review.error ?? 'The review failed.'}`)
      else if (review.status === 'done' && review.notMerged) toast.show(`${card.code}: ${review.notMerged}`)
    },
    onError: (e, card) =>
      isMainDirty(e) && onBlocked ? onBlocked(card) : toast.error(`Couldn’t auto-review: ${errorMessage(e)}`),
  })
}

/**
 * The AI review of a card in Review: an independent agent reads the changes,
 * lists problems and judges each acceptance item. Run review is advice only;
 * Auto-review approves and merges the card when everything passes.
 * `onUseFindings` drops the findings into Request changes; `onApproveBlocked`
 * opens the resolver when uncommitted changes stop Auto-review's merge.
 */
export function AiReviewSection({
  card,
  onUseFindings,
  onApproveBlocked,
}: {
  card: Card
  onUseFindings?: (text: string) => void
  onApproveBlocked?: (card: Card) => void
}) {
  const review = useCardReview(card.id)
  const start = useReviewCard()
  const auto = useAutoReview(card.projectId, onApproveBlocked)
  const cancel = useCancelCardReview()
  const toast = useToast()
  const latest = review.data ?? null
  const running = start.isPending || auto.isPending || latest?.status === 'running'
  const autoRunning = auto.isPending || (latest?.status === 'running' && latest.auto)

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
          <>
            <Button size="sm" variant="ghost" notch="none" icon={ScanSearch} disabled={review.isLoading} onClick={run}>
              {latest ? 'Review again' : 'Run review'}
            </Button>
            <Button
              size="sm"
              variant="ghost"
              notch="none"
              icon={GitMerge}
              disabled={review.isLoading}
              onClick={() => auto.mutate(card)}
            >
              Auto-review
            </Button>
          </>
        )
      }
    >
      {running ? (
        <div className="flex justify-start">
          <Spinner label={autoRunning ? 'Reviewing, then merging if it passes…' : 'Reviewing the changes…'} />
        </div>
      ) : latest ? (
        <ReviewResult review={latest} onUseFindings={onUseFindings} />
      ) : (
        <p className="text-xs text-fg-faint">
          An independent agent checks the changes and the acceptance criteria. Auto-review merges if all pass.
        </p>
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
  return (
    <>
      {review.notMerged && <p className="text-xs font-medium text-warn">{review.notMerged}</p>}
      {review.findings.length === 0 ? (
        <p className="flex items-center gap-1.5 text-xs text-accent">
          <CheckCheck size={13} strokeWidth={1.75} aria-hidden="true" />
          Nothing found.
        </p>
      ) : null}
      {review.summary && <p className="text-xs text-fg-secondary">{review.summary}</p>}
      {review.checks.length > 0 && (
        <ul aria-label="Checks" className="flex flex-col border border-line bg-canvas/60">
          {review.checks.map((c) => (
            <li
              key={c.itemId}
              aria-label={`${c.passed ? 'Passed' : 'Failed'}: ${c.text}`}
              className="flex gap-2 border-b border-line px-3 py-2 last:border-b-0"
            >
              {c.passed ? (
                <Check size={13} strokeWidth={2} className="mt-0.5 shrink-0 text-accent" aria-hidden="true" />
              ) : (
                <X size={13} strokeWidth={2} className="mt-0.5 shrink-0 text-danger" aria-hidden="true" />
              )}
              <span className="flex min-w-0 flex-col gap-0.5">
                <span className="text-xs text-fg">{c.text}</span>
                {c.reason && <span className="text-[11px] text-fg-faint">{c.reason}</span>}
              </span>
            </li>
          ))}
        </ul>
      )}
      {review.findings.length > 0 && (
        <ul aria-label="Findings" className="flex flex-col border border-line bg-canvas/60">
          {review.findings.map((f, i) => (
            <li key={i} className="flex flex-col gap-0.5 border-b border-line px-3 py-2 last:border-b-0">
              {(findingPlace(f) || f.blocking) && (
                <span className="flex items-center gap-2 text-[11px]">
                  {f.blocking && <span className="font-medium text-danger">Blocking</span>}
                  {findingPlace(f) && <span className="truncate font-mono text-fg-faint">{findingPlace(f)}</span>}
                </span>
              )}
              <span className="text-xs text-fg">{f.issue}</span>
            </li>
          ))}
        </ul>
      )}
      <div className="flex items-center justify-between gap-3">
        {meta}
        {onUseFindings && review.findings.length > 0 && (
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
