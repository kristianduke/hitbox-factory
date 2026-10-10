import type { ReactNode } from 'react'
import { cx } from '../../lib/cx'
import { Avatar } from '../ui/Avatar'
import { Badge } from '../ui/Badge'
import type { Tag } from '../ui/TagInput'

export type KanbanCardTag = Tag

/**
 * The usual card for a `KanbanBoard`: `renderCard={(item) => <KanbanCard … />}`.
 * Anything else works as a card too; the board only cares about `id`.
 *
 * Not a button: the board's drag wrapper is the focusable element. Give it an
 * `onClick` for opening detail, the board's 5px drag threshold keeps clicks
 * and drags apart.
 */
export function KanbanCard({
  title,
  code,
  description,
  tags = [],
  assignee,
  footer,
  codeAside,
  corner,
  onClick,
  className,
}: {
  title: ReactNode
  /** Short monospace reference, e.g. `HB-142`. */
  code?: string
  description?: ReactNode
  tags?: KanbanCardTag[]
  assignee?: { name: string; avatarUrl?: string | null }
  /** Extra content on the bottom row, left of the assignee. */
  footer?: ReactNode
  /** Inline after `code`, same line, e.g. a priority marker. */
  codeAside?: ReactNode
  /** Top right, level with `code`, e.g. a status badge. The title wraps around it. */
  corner?: ReactNode
  onClick?: () => void
  className?: string
}) {
  const hasFoot = tags.length > 0 || assignee || footer

  return (
    <article
      onClick={onClick}
      className={cx(
        'flow-root border border-line bg-canvas px-3 pb-3 pt-2 transition-colors duration-200 ease-out hover:border-line-strong hover:bg-raised',
        className,
      )}
    >
      {corner && (
        <div
          data-corner
          className={cx('float-right ml-2 flex items-center empty:hidden', (code || codeAside) ? 'h-4' : 'h-5')}
        >
          {corner}
        </div>
      )}
      {(code || codeAside) && (
        <p className="flex h-4 items-center gap-1.5 font-mono text-[10px] tracking-wider text-fg-faint">
          {code && <span>{code}</span>}
          {codeAside}
        </p>
      )}
      <p className={cx('text-sm text-fg', (code || codeAside) ? 'mt-0.5' : null)}>{title}</p>
      {description && <p className="mt-1 line-clamp-2 text-xs text-fg-muted">{description}</p>}

      {hasFoot && (
        <div className="mt-3 flex items-end justify-between gap-2">
          <div className="flex min-w-0 flex-wrap items-center gap-1">
            {tags.map((tag) => (
              <Badge key={tag.label} tone={tag.tone}>
                {tag.label}
              </Badge>
            ))}
            {footer}
          </div>
          {assignee && (
            <span title={assignee.name}>
              <Avatar name={assignee.name} src={assignee.avatarUrl} size="sm" />
            </span>
          )}
        </div>
      )}
    </article>
  )
}
