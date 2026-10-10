import { useState } from 'react'
import { ChevronRight, FileMinus2, FilePen, FilePlus2, FileSymlink, GitCommitHorizontal } from 'lucide-react'
import type { CardDiff, FileChange, FileDiff } from '../../bindings'
import { cx } from '../../lib/cx'
import { formatAgo } from './format'

/** Files with more changed lines than this start collapsed. */
const COLLAPSE_OVER = 400

const changeMeta: Record<FileChange, { label: string; letter: string; className: string; icon: typeof FilePen }> = {
  added: { label: 'Added', letter: 'A', className: 'text-accent', icon: FilePlus2 },
  modified: { label: 'Modified', letter: 'M', className: 'text-warn', icon: FilePen },
  deleted: { label: 'Deleted', letter: 'D', className: 'text-danger', icon: FileMinus2 },
  renamed: { label: 'Renamed', letter: 'R', className: 'text-fg-muted', icon: FileSymlink },
}

/**
 * Everything an agent changed on a card: a file list down the side, each
 * file as a unified diff with old/new line numbers, and the commits behind it.
 * Big files start collapsed so a large card still opens instantly. Also
 * shows the project folder's uncommitted changes (`source: 'main'`).
 */
export function DiffView({ diff, className }: { diff: CardDiff; className?: string }) {
  const [collapsed, setCollapsed] = useState<Set<string>>(
    () => new Set(diff.files.filter((f) => f.additions + f.deletions > COLLAPSE_OVER).map((f) => f.path)),
  )
  const toggle = (path: string) =>
    setCollapsed((c) => {
      const next = new Set(c)
      if (next.has(path)) next.delete(path)
      else next.add(path)
      return next
    })

  if (diff.source === 'none' || diff.files.length === 0) {
    return (
      <div className={cx('border border-dashed border-line px-6 py-12 text-center text-sm text-fg-muted', className)}>
        {diff.source === 'none'
          ? 'No changes yet.'
          : diff.source === 'main'
            ? 'No uncommitted changes.'
            : 'The agent hasn’t changed any files.'}
      </div>
    )
  }

  return (
    <div className={cx('flex min-h-0 flex-col gap-3', className)}>
      <Summary diff={diff} />
      <div className="flex min-h-0 flex-1 gap-4">
        <nav aria-label="Changed files" className="hidden w-64 shrink-0 flex-col gap-3 overflow-y-auto md:flex">
          <ul className="flex flex-col">
            {diff.files.map((f) => {
              const m = changeMeta[f.change]
              return (
                <li key={f.path}>
                  <a
                    href={`#diff-${anchor(f.path)}`}
                    onClick={(e) => {
                      e.preventDefault()
                      document
                        .getElementById(`diff-${anchor(f.path)}`)
                        ?.scrollIntoView({ block: 'start', behavior: 'smooth' })
                    }}
                    className="flex items-center gap-2 px-2 py-1 text-xs transition-colors hover:bg-fill"
                    title={f.path}
                  >
                    <span className={cx('w-3 shrink-0 font-mono font-semibold', m.className)} aria-label={m.label}>
                      {m.letter}
                    </span>
                    <span className="min-w-0 flex-1 truncate text-left text-fg-secondary" dir="rtl">
                      {/* rtl + bdi: long paths truncate at the start, keeping the file name. */}
                      <bdi>{f.path}</bdi>
                    </span>
                    <Counts file={f} />
                  </a>
                </li>
              )
            })}
          </ul>
          {diff.commits.length > 0 && <Commits diff={diff} />}
        </nav>

        <div className="flex min-w-0 flex-1 flex-col gap-3 overflow-y-auto">
          {diff.files.map((f) => (
            <FileBlock key={f.path} file={f} collapsed={collapsed.has(f.path)} onToggle={() => toggle(f.path)} />
          ))}
        </div>
      </div>
    </div>
  )
}

function Summary({ diff }: { diff: CardDiff }) {
  return (
    <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1 text-xs">
      <p className="text-fg-secondary">
        {diff.files.length} file{diff.files.length === 1 ? '' : 's'} changed{' '}
        <span className="font-mono text-accent">+{diff.additions}</span>{' '}
        <span className="font-mono text-danger">−{diff.deletions}</span>
      </p>
      <p className="text-fg-faint">
        {diff.source === 'merged' ? (
          <>
            Merged into <code className="font-mono">{diff.base}</code>
          </>
        ) : diff.source === 'main' ? (
          <>
            Uncommitted on <code className="font-mono">{diff.branch ?? diff.base}</code>
          </>
        ) : (
          <>
            On <code className="font-mono">{diff.branch}</code> vs <code className="font-mono">{diff.base}</code>
            {diff.uncommitted && <span className="text-warn"> · includes uncommitted changes</span>}
          </>
        )}
      </p>
    </div>
  )
}

function Commits({ diff }: { diff: CardDiff }) {
  return (
    <section>
      <h3 className="mb-1 text-[10px] font-medium uppercase tracking-wider text-fg-faint">
        Commits <span className="font-mono">{diff.commits.length}</span>
      </h3>
      <ul className="flex flex-col gap-1.5">
        {diff.commits.map((c) => (
          <li key={c.sha} className="flex items-start gap-1.5 text-xs">
            <GitCommitHorizontal
              size={13}
              strokeWidth={1.75}
              aria-hidden="true"
              className="mt-px shrink-0 text-fg-faint"
            />
            <span className="min-w-0">
              <span className="block text-fg-secondary">{c.subject}</span>
              <span className="font-mono text-[10px] text-fg-faint">
                {c.sha.slice(0, 7)} · {c.author} · {formatAgo(c.at)}
              </span>
            </span>
          </li>
        ))}
      </ul>
    </section>
  )
}

function Counts({ file }: { file: FileDiff }) {
  return (
    <span className="shrink-0 font-mono text-[10px]">
      {file.additions > 0 && <span className="text-accent">+{file.additions}</span>}
      {file.additions > 0 && file.deletions > 0 && ' '}
      {file.deletions > 0 && <span className="text-danger">−{file.deletions}</span>}
    </span>
  )
}

function FileBlock({ file: f, collapsed, onToggle }: { file: FileDiff; collapsed: boolean; onToggle: () => void }) {
  const m = changeMeta[f.change]
  const Icon = m.icon
  return (
    <section id={`diff-${anchor(f.path)}`} aria-label={f.path} className="scroll-mt-2 border border-line bg-canvas/60">
      <button
        type="button"
        aria-expanded={!collapsed}
        onClick={onToggle}
        className="sticky top-0 z-10 flex w-full items-center gap-2 border-b border-line bg-raised px-3 py-2 text-left text-xs"
      >
        <ChevronRight
          size={13}
          strokeWidth={1.75}
          aria-hidden="true"
          className={cx('shrink-0 text-fg-faint transition-transform duration-150', !collapsed && 'rotate-90')}
        />
        <Icon size={14} strokeWidth={1.75} aria-hidden="true" className={cx('shrink-0', m.className)} />
        <span className="min-w-0 flex-1 truncate font-mono text-fg">
          {f.oldPath && <span className="text-fg-faint">{f.oldPath} → </span>}
          {f.path}
        </span>
        <Counts file={f} />
      </button>

      {!collapsed &&
        (f.binary ? (
          <p className="px-3 py-3 text-xs text-fg-faint">Binary file, not shown.</p>
        ) : f.hunks.length === 0 ? (
          <p className="px-3 py-3 text-xs text-fg-faint">
            {f.truncated
              ? 'Too large to show.'
              : f.change === 'renamed'
                ? 'Renamed without changes.'
                : 'No content changes.'}
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse font-mono text-[12px] leading-5">
              <tbody>
                {f.hunks.map((h, hi) => (
                  <HunkRows key={hi} header={h.header} lines={h.lines} />
                ))}
              </tbody>
            </table>
            {f.truncated && (
              <p className="border-t border-line px-3 py-2 text-xs text-fg-faint">
                Cut short. The rest of this file isn’t shown.
              </p>
            )}
          </div>
        ))}
    </section>
  )
}

function HunkRows({ header, lines }: { header: string; lines: FileDiff['hunks'][number]['lines'] }) {
  return (
    <>
      <tr>
        <td colSpan={3} className="bg-fill px-3 py-0.5 text-[11px] text-fg-faint">
          {header}
        </td>
      </tr>
      {lines.map((l, i) => (
        <tr key={i} className={cx(l.kind === 'added' && 'bg-accent-fill', l.kind === 'removed' && 'bg-danger-fill')}>
          <td className="w-12 border-r border-line px-2 text-right text-fg-dim select-none">{l.oldLine ?? ''}</td>
          <td className="w-12 border-r border-line px-2 text-right text-fg-dim select-none">{l.newLine ?? ''}</td>
          <td className="px-3 whitespace-pre text-fg-secondary">
            <span
              aria-hidden="true"
              className={cx(
                'inline-block w-3 select-none',
                l.kind === 'added' ? 'text-accent' : l.kind === 'removed' ? 'text-danger' : 'text-transparent',
              )}
            >
              {l.kind === 'added' ? '+' : l.kind === 'removed' ? '−' : ' '}
            </span>
            {l.text}
          </td>
        </tr>
      ))}
    </>
  )
}

const anchor = (path: string) => path.replace(/[^a-zA-Z0-9]+/g, '-')
