import { BookOpen, FileText, Folder } from 'lucide-react'
import { useParams, useSearchParams } from 'react-router'
import type { DocNode } from '../bindings'
import { errorMessage } from '../api/client'
import { useDoc, useDocs, useProject } from '../api/queries'
import { Skeleton, Spinner } from '../components/ui/Loading'
import { Markdown } from '../components/ui/Markdown'
import { cx } from '../lib/cx'

/**
 * Docs: the markdown pages in the repository's `docs/` folder, as the project
 * folder (main) has them. A page tree on the left, the open page on the
 * right. Read only: agents write the pages on their card branches and they
 * arrive here when the card merges.
 */
export function DocsPage() {
  const { projectId = '' } = useParams()
  const project = useProject(projectId)
  const docs = useDocs(projectId)
  // The open page lives in the URL (`?page=…`), so it stays put while the tab is open.
  const [params, setParams] = useSearchParams()

  const tree = docs.data ?? []
  const picked = params.get('page')
  const open = picked !== null && hasPage(tree, picked) ? picked : firstPage(tree)
  const page = useDoc(projectId, open)

  return (
    <div className="flex h-full flex-col">
      <header className="shrink-0 border-b border-line bg-canvas/80 px-6 py-3">
        <h1 className="heading text-2xl text-fg">Docs</h1>
      </header>

      {docs.isPending ? (
        <div className="flex flex-col gap-2 p-6">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-6 w-48" />
          ))}
        </div>
      ) : docs.isError ? (
        <div className="p-6">
          <p className="border border-danger-line bg-danger-fill px-4 py-2.5 text-sm text-danger">
            Couldn’t read the docs: {errorMessage(docs.error)}
          </p>
        </div>
      ) : tree.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center px-6 text-center">
          <BookOpen size={28} strokeWidth={1.5} className="text-fg-faint" aria-hidden="true" />
          <h2 className="mt-3 text-sm font-medium text-fg">No docs yet</h2>
          <p className="mt-1 max-w-md text-sm text-fg-muted">
            Add <code className="font-mono text-fg-secondary">.md</code> pages to{' '}
            <code className="font-mono text-fg-secondary">docs/</code> in{' '}
            {project.data ? <span className="text-fg-secondary">{project.data.repoPath}</span> : 'the project folder'}, or
            ask for them on a card. Agents keep them up to date.
          </p>
        </div>
      ) : (
        <div className="flex min-h-0 flex-1">
          <nav aria-label="Pages" className="w-64 shrink-0 overflow-y-auto border-r border-line bg-canvas/60 py-3">
            <Tree nodes={tree} open={open} onOpen={(path) => setParams({ page: path })} />
          </nav>
          <article aria-label="Page" className="min-w-0 flex-1 overflow-y-auto px-8 py-6">
            <div className="mx-auto max-w-3xl">
              {open && <p className="mb-4 font-mono text-[11px] text-fg-faint">docs/{open}</p>}
              {page.isPending ? (
                <Spinner label="Loading page…" />
              ) : page.isError ? (
                <p className="border border-danger-line bg-danger-fill px-4 py-2.5 text-sm text-danger">
                  {errorMessage(page.error)}
                </p>
              ) : (
                <Markdown>{page.data.markdown}</Markdown>
              )}
            </div>
          </article>
        </div>
      )}
    </div>
  )
}

/** Folders and their pages, indented by depth. Folders are labels; pages open. */
function Tree({
  nodes,
  open,
  onOpen,
  depth = 0,
}: {
  nodes: DocNode[]
  open: string | null
  onOpen: (path: string) => void
  depth?: number
}) {
  const indent = { paddingLeft: `${1 + depth * 0.875}rem` }
  return (
    <ul className="flex flex-col">
      {nodes.map((n) =>
        n.isFolder ? (
          <li key={n.path}>
            <p style={indent} className="flex h-8 items-center gap-1.5 pr-3 text-xs text-fg-muted">
              <Folder size={13} strokeWidth={1.75} aria-hidden="true" className="shrink-0" />
              <span className="truncate">{n.title}</span>
            </p>
            <Tree nodes={n.children} open={open} onOpen={onOpen} depth={depth + 1} />
          </li>
        ) : (
          <li key={n.path}>
            <button
              type="button"
              title={n.path}
              aria-current={n.path === open ? 'page' : undefined}
              onClick={() => onOpen(n.path)}
              style={indent}
              className={cx(
                'flex h-8 w-full items-center gap-1.5 pr-3 text-left text-sm transition-colors duration-200',
                n.path === open ? 'bg-fill-hover text-fg' : 'text-fg-muted hover:bg-fill hover:text-fg',
              )}
            >
              <FileText size={13} strokeWidth={1.75} aria-hidden="true" className="shrink-0" />
              <span className="truncate">{n.title}</span>
            </button>
          </li>
        ),
      )}
    </ul>
  )
}

function firstPage(nodes: DocNode[]): string | null {
  for (const n of nodes) {
    const found = n.isFolder ? firstPage(n.children) : n.path
    if (found) return found
  }
  return null
}

function hasPage(nodes: DocNode[], path: string): boolean {
  return nodes.some((n) => (n.isFolder ? hasPage(n.children, path) : n.path === path))
}
