import { Fragment } from 'react'
import type { ReactNode } from 'react'
import { cx } from '../../lib/cx'
import { FactoryLogo } from '../brand/FactoryLogo'
import { ThemeToggle } from '../../theme/ThemeToggle'
import { WindowControls } from './WindowControls'

/** The `h-6 w-px` hairline between groups in a bar. */
export function BarDivider() {
  return <span aria-hidden="true" className="h-6 w-px shrink-0 bg-line" />
}

/**
 * The house app bar, doubling as the titlebar on desktop: sticky, 60px, solid
 * canvas (chrome, not glass), full-bleed. The whole bar is a drag region;
 * interactive children opt out by being buttons.
 *
 * `home` turns the mark and title into a link (props for an anchor, from
 * `useRouterLink`); only the link itself stops dragging.
 *
 * `trail` is the breadcrumb-ish subject after the mark; `nav` sits after it,
 * past a divider; `children` go on the right, before the theme toggle and
 * window controls.
 */
export function AppBar({
  title = 'Factory',
  home,
  trail = [],
  nav,
  children,
  previewWindowControls = false,
}: {
  title?: string
  home?: React.AnchorHTMLAttributes<HTMLAnchorElement>
  trail?: ReactNode[]
  /** Section links (`AppBarLink`s). */
  nav?: ReactNode
  children?: ReactNode
  /** Show the window buttons outside Tauri, for Storybook. */
  previewWindowControls?: boolean
}) {
  const mark = (
    <>
      <FactoryLogo className="h-6 w-6 shrink-0 text-fg" />
      {/* Inside the link the title must not be a drag target, or it would swallow the click. */}
      <span data-tauri-drag-region={home ? undefined : true} className="heading truncate text-sm leading-none text-fg">
        {title}
      </span>
    </>
  )
  return (
    <header
      data-tauri-drag-region
      className="sticky top-0 z-50 flex h-15 shrink-0 items-center gap-3 border-b border-line bg-canvas px-4"
    >
      <div data-tauri-drag-region className="flex min-w-0 items-center gap-2">
        {home ? (
          <a
            {...home}
            aria-label="All projects"
            title="All projects"
            className="flex min-w-0 items-center gap-2 text-fg transition-opacity hover:opacity-80"
          >
            {mark}
          </a>
        ) : (
          mark
        )}
        {trail.map((crumb, i) => (
          <Fragment key={i}>
            <span aria-hidden="true" className="text-fg-dim">
              /
            </span>
            <span data-tauri-drag-region className="truncate text-sm text-fg-muted">
              {crumb}
            </span>
          </Fragment>
        ))}
      </div>

      {nav && (
        <>
          <BarDivider />
          <nav aria-label="Sections" className="flex items-center gap-1">
            {nav}
          </nav>
        </>
      )}

      <div data-tauri-drag-region className="ml-auto flex items-center gap-3">
        {children && (
          <>
            {children}
            <BarDivider />
          </>
        )}
        <ThemeToggle />
        <WindowControls preview={previewWindowControls} />
      </div>
    </header>
  )
}

/**
 * A section link for the bar's `nav`. Pass `active` from the router; the
 * active link gets the accent underline that sits on the bar's own hairline.
 */
export function AppBarLink({
  active,
  icon: Icon,
  children,
  ...anchor
}: React.AnchorHTMLAttributes<HTMLAnchorElement> & {
  active?: boolean
  icon?: React.ComponentType<{ size?: number; strokeWidth?: number; className?: string }>
}) {
  return (
    <a
      aria-current={active ? 'page' : undefined}
      className={cx(
        'relative flex h-15 items-center gap-1.5 px-3 text-sm transition-colors duration-200',
        active ? 'text-fg' : 'text-fg-muted hover:text-fg',
      )}
      {...anchor}
    >
      {Icon && <Icon size={14} strokeWidth={1.75} aria-hidden="true" />}
      {children}
      <span
        aria-hidden="true"
        className={cx(
          'absolute inset-x-3 -bottom-px h-0.5 bg-accent transition-opacity duration-200',
          active ? 'opacity-100' : 'opacity-0',
        )}
      />
    </a>
  )
}
