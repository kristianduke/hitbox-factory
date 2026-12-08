import type { KeyboardEvent, ReactNode } from 'react'
import { cx } from '../../lib/cx'

export interface TabItem {
  id: string
  label: string
  /** A small count after the label (runs, findings). */
  count?: number
  /**
   * A small warn dot after the label, for something the tab holds that needs
   * noticing (unsaved changes). The text is what screen readers hear for it.
   */
  mark?: string
}

/**
 * A row of tabs. Controlled: pass the selected `value` and switch it in
 * `onChange`. Arrow keys, Home and End move along the row, and only the
 * selected tab is in the Tab order.
 *
 * `id` ties the tabs to their `TabPanel`s: give each panel the same `id`.
 */
export function Tabs({
  id,
  label,
  items,
  value,
  onChange,
  className,
}: {
  id: string
  /** The tablist's accessible name. */
  label: string
  items: TabItem[]
  value: string
  onChange: (id: string) => void
  className?: string
}) {
  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    const at = items.findIndex((t) => t.id === value)
    const to =
      e.key === 'ArrowRight'
        ? (at + 1) % items.length
        : e.key === 'ArrowLeft'
          ? (at - 1 + items.length) % items.length
          : e.key === 'Home'
            ? 0
            : e.key === 'End'
              ? items.length - 1
              : -1
    if (to < 0) return
    e.preventDefault()
    onChange(items[to].id)
    document.getElementById(tabId(id, items[to].id))?.focus()
  }

  return (
    <div role="tablist" aria-label={label} onKeyDown={onKeyDown} className={cx('flex flex-wrap gap-1', className)}>
      {items.map((t) => {
        const selected = t.id === value
        return (
          <button
            key={t.id}
            id={tabId(id, t.id)}
            type="button"
            role="tab"
            aria-selected={selected}
            aria-controls={panelId(id, t.id)}
            tabIndex={selected ? 0 : -1}
            onClick={() => onChange(t.id)}
            className={cx(
              'flex items-center gap-1.5 border px-2.5 py-1 text-xs transition',
              selected
                ? 'border-line-strong bg-fill-hover text-fg'
                : 'border-transparent text-fg-muted hover:bg-fill hover:text-fg',
            )}
          >
            {t.label}
            {t.count !== undefined && <span className="font-mono text-[11px] text-fg-faint">{t.count}</span>}
            {t.mark && (
              <>
                <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-warn" />
                <span className="sr-only">({t.mark})</span>
              </>
            )}
          </button>
        )
      })}
    </div>
  )
}

/**
 * One tab's content. Hidden panels stay mounted, so what's typed in one
 * (a half-written answer) survives a look at another.
 */
export function TabPanel({
  tabs,
  id,
  selected,
  className,
  children,
}: {
  /** The `id` given to `Tabs`. */
  tabs: string
  /** The tab's own id. */
  id: string
  selected: boolean
  className?: string
  children: ReactNode
}) {
  return (
    <div
      id={panelId(tabs, id)}
      role="tabpanel"
      aria-labelledby={tabId(tabs, id)}
      hidden={!selected}
      className={cx(selected ? className : 'hidden')}
    >
      {children}
    </div>
  )
}

const tabId = (tabs: string, id: string) => `${tabs}-tab-${id}`
const panelId = (tabs: string, id: string) => `${tabs}-panel-${id}`
