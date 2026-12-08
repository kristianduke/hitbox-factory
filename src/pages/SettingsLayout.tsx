import type { ReactNode } from 'react'
import { useSearchParams } from 'react-router'
import { Button } from '../components/ui/Button'
import { StatusDot } from '../components/ui/Badge'
import { TabPanel, Tabs } from '../components/ui/Tabs'

export interface SettingsTab {
  id: string
  label: string
  /** Holds unsaved edits: the tab gets a dot. */
  dirty?: boolean
  /**
   * The tab's cards. They sit in a grid, two columns on wide windows and one
   * on narrow ones; give a card `SPAN_ALL` to take the full width.
   */
  content: ReactNode
}

/** For a card that takes a settings tab's full width (long text, lists). */
export const SPAN_ALL = 'lg:col-span-2'

/**
 * A settings screen: one form split over tabs, with a bar on top that stays
 * in view while the page scrolls: the title, the tabs, an "Unsaved changes"
 * note and Revert / Save changes. Every tab stays mounted, so edits on one
 * survive a look at another, and one Save saves them all.
 *
 * The selected tab is the URL's `?tab=` (the first tab leaves it off), so a
 * refresh, or a save that remounts the form, keeps it.
 */
export function SettingsLayout({
  id,
  title,
  tabs,
  dirty,
  saving,
  onSave,
  onRevert,
}: {
  /** Ties the tabs to their panels. */
  id: string
  title: string
  tabs: SettingsTab[]
  dirty: boolean
  saving: boolean
  onSave: () => void
  /** Puts every field back as saved. Leave out for no Revert button. */
  onRevert?: () => void
}) {
  const [tab, pick] = useSettingsTab(tabs.map((t) => t.id))
  return (
    // Its own scroller: the frames around pages are a screen tall, and a
    // sticky bar can't outlast the box it's in.
    <div className="h-full overflow-y-auto">
      <div className="sticky top-0 z-40 border-b border-line bg-canvas/90 backdrop-blur-md">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-x-6 gap-y-3 px-6 py-3">
          <h1 className="heading text-xl text-fg">{title}</h1>
          <Tabs
            id={id}
            label={title}
            items={tabs.map((t) => ({ id: t.id, label: t.label, mark: t.dirty ? 'unsaved changes' : undefined }))}
            value={tab}
            onChange={pick}
          />
          <div className="ml-auto flex items-center gap-3">
            <p role="status" className="flex items-center gap-2 text-xs text-warn">
              {dirty && (
                <>
                  <StatusDot tone="warn" />
                  Unsaved changes
                </>
              )}
            </p>
            {onRevert && (
              <Button variant="ghost" disabled={!dirty || saving} onClick={onRevert}>
                Revert
              </Button>
            )}
            <Button variant="primary" disabled={!dirty} loading={saving} onClick={onSave}>
              Save changes
            </Button>
          </div>
        </div>
      </div>
      <div className="mx-auto max-w-7xl px-6 py-6">
        {tabs.map((t) => (
          <TabPanel key={t.id} tabs={id} id={t.id} selected={t.id === tab} className="grid items-start gap-4 lg:grid-cols-2">
            {t.content}
          </TabPanel>
        ))}
      </div>
    </div>
  )
}

/** The selected tab, kept in the URL's `?tab=`; anything unknown is the first. */
function useSettingsTab(ids: string[]): [string, (id: string) => void] {
  const [params, setParams] = useSearchParams()
  const asked = params.get('tab')
  const tab = asked && ids.includes(asked) ? asked : ids[0]
  function pick(id: string) {
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev)
        if (id === ids[0]) next.delete('tab')
        else next.set('tab', id)
        return next
      },
      // Tabs aren't places to go Back to.
      { replace: true },
    )
  }
  return [tab, pick]
}
