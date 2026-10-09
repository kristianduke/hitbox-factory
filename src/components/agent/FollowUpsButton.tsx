import { useState } from 'react'
import { ListPlus, Sparkles } from 'lucide-react'
import { ContextMenu } from '../ui/ContextMenu'
import type { ContextMenuPoint } from '../ui/ContextMenu'

/**
 * A count of what an agent left for later; click for the list, and pick one to
 * hand to `onGenerate`. Draws nothing when there's nothing left.
 *
 * Made for inside a draggable card: its pointer, key and click events stop here
 * (the menu's too, as React bubbles portals), so it neither opens the card nor
 * starts a drag.
 */
export function FollowUpsButton({
  followUps,
  onGenerate,
}: {
  followUps: string[]
  onGenerate: (followUp: string) => void
}) {
  const [at, setAt] = useState<ContextMenuPoint | null>(null)
  if (followUps.length === 0) return null
  const label = `${followUps.length} left for later`

  return (
    <span
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => e.stopPropagation()}
    >
      <button
        type="button"
        title={label}
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={at !== null}
        onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect()
          setAt({ x: r.left, y: r.bottom + 2 })
        }}
        className="flex cursor-pointer items-center gap-0.5 text-fg-faint transition hover:text-fg focus-visible:outline-1 focus-visible:outline-accent-line"
      >
        <ListPlus size={11} strokeWidth={1.75} aria-hidden="true" />
        {followUps.length}
      </button>
      <ContextMenu
        at={at}
        onClose={() => setAt(null)}
        aria-label="Left for later"
        items={followUps.map((f) => ({ label: f, icon: Sparkles, onSelect: () => onGenerate(f) }))}
      />
    </span>
  )
}
