import { useEffect, useRef, useState } from 'react'
import { ChevronDown, Hand, RefreshCw, SquareTerminal } from 'lucide-react'
import { profileSummary } from '../../api/profiles'
import type { RunProfile } from '../../bindings'
import { cx } from '../../lib/cx'
import { Badge } from '../ui/Badge'
import { Button } from '../ui/Button'
import { Dialog } from '../ui/Dialog'
import { IconButton } from '../ui/IconButton'

interface Choice {
  profileId: string
  rerunSetup: boolean
}

/**
 * Run a card's work from its worktree with one of the project's run profiles.
 * One profile runs straight away; several open a menu to pick from. Profiles
 * whose setup has run offer "Run setup again" (in the same menu, or behind
 * the chevron when there's only one). While an agent is working on the card
 * it asks first: the agent is using that folder. A run paused at an approve
 * step shows as waiting.
 */
export function RunButton({
  profiles,
  setupRan = [],
  running = [],
  waiting = [],
  agentWorking = false,
  cardCode,
  pending = false,
  onRun,
}: {
  profiles: RunProfile[]
  /** Profiles whose setup has run in this worktree. */
  setupRan?: string[]
  /** Profiles running on this card now. */
  running?: string[]
  /** Of those, the ones paused at an approve step. */
  waiting?: string[]
  /** An agent is working on the card: warn before running. */
  agentWorking?: boolean
  cardCode?: string
  pending?: boolean
  onRun: (profileId: string, rerunSetup: boolean) => void
}) {
  const [menuOpen, setMenuOpen] = useState(false)
  const [confirm, setConfirm] = useState<Choice | null>(null)
  const wrapper = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!menuOpen) return
    const onDown = (e: MouseEvent) => {
      if (!wrapper.current?.contains(e.target as Node)) setMenuOpen(false)
    }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [menuOpen])

  if (profiles.length === 0) return null

  const canSetUpAgain = (p: RunProfile) => setupRan.includes(p.id) && (!!p.setupCommand || p.copyFiles.length > 0)
  const items = profiles.flatMap((p) => {
    const busy = running.includes(p.id)
    const state = waiting.includes(p.id) ? 'Waiting for approval' : 'Running'
    const list = [{ key: p.id, label: p.name, hint: busy ? state : profileSummary(p), choice: { profileId: p.id, rerunSetup: false }, busy }]
    if (canSetUpAgain(p)) {
      list.push({
        key: `${p.id}-setup`,
        label: profiles.length === 1 ? 'Run setup again' : `${p.name}: run setup again`,
        hint: busy ? state : (p.setupCommand ?? 'Copy local files again'),
        choice: { profileId: p.id, rerunSetup: true },
        busy,
      })
    }
    return list
  })

  function pick(choice: Choice) {
    setMenuOpen(false)
    if (agentWorking) setConfirm(choice)
    else onRun(choice.profileId, choice.rerunSetup)
  }

  const single = profiles.length === 1 ? profiles[0] : null
  const singleBusy = single ? running.includes(single.id) : false

  return (
    <div ref={wrapper} className="relative flex items-center">
      {profiles.some((p) => waiting.includes(p.id)) && (
        <Badge tone="warn" icon={Hand} className="mr-2">
          Waiting for approval
        </Badge>
      )}
      {single ? (
        <>
          <Button
            icon={SquareTerminal}
            loading={pending}
            disabled={singleBusy}
            title={singleBusy ? `${single.name} is running` : profileSummary(single)}
            onClick={() => pick({ profileId: single.id, rerunSetup: false })}
          >
            Run {single.name}
          </Button>
          {items.length > 1 && (
            <IconButton
              label="More run options"
              icon={ChevronDown}
              aria-haspopup="menu"
              aria-expanded={menuOpen}
              className="ml-1"
              onClick={() => setMenuOpen((o) => !o)}
            />
          )}
        </>
      ) : (
        <Button
          icon={SquareTerminal}
          loading={pending}
          aria-haspopup="menu"
          aria-expanded={menuOpen}
          onClick={() => setMenuOpen((o) => !o)}
        >
          Run
          <ChevronDown size={14} strokeWidth={1.75} aria-hidden="true" />
        </Button>
      )}

      {menuOpen && (
        <div
          role="menu"
          aria-label="Run profiles"
          className="fade-in absolute right-0 bottom-full z-10 mb-1 flex w-72 flex-col border border-line bg-canvas py-1 shadow-lg shadow-black/40"
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              // Close the menu, not the card around it.
              e.preventDefault()
              setMenuOpen(false)
            }
          }}
        >
          {items.map((item, i) => (
            <button
              key={item.key}
              type="button"
              role="menuitem"
              autoFocus={i === 0}
              disabled={item.busy}
              onClick={() => pick(item.choice)}
              className={cx(
                'flex items-start gap-2 px-3 py-2 text-left transition hover:bg-fill-hover focus-visible:bg-fill-hover focus-visible:outline-none disabled:opacity-50',
              )}
            >
              {item.choice.rerunSetup ? (
                <RefreshCw size={14} strokeWidth={1.75} aria-hidden="true" className="mt-0.5 shrink-0 text-fg-muted" />
              ) : (
                <SquareTerminal size={14} strokeWidth={1.75} aria-hidden="true" className="mt-0.5 shrink-0 text-fg-muted" />
              )}
              <span className="min-w-0">
                <span className="block text-sm text-fg">{item.label}</span>
                <span className="block truncate font-mono text-[11px] text-fg-faint">{item.hint}</span>
              </span>
            </button>
          ))}
        </div>
      )}

      <Dialog
        open={confirm !== null}
        onClose={() => setConfirm(null)}
        title="An agent is working here"
        description={`The agent on ${cardCode ?? 'this card'} is using its worktree. Running now can get in its way, or pick up half-made changes.`}
        footer={
          <>
            <Button variant="ghost" onClick={() => setConfirm(null)}>
              Cancel
            </Button>
            <Button
              variant="primary"
              icon={SquareTerminal}
              onClick={() => {
                if (confirm) onRun(confirm.profileId, confirm.rerunSetup)
                setConfirm(null)
              }}
            >
              Run anyway
            </Button>
          </>
        }
      />
    </div>
  )
}
