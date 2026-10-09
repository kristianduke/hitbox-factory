import { useState } from 'react'
import { FolderGit2, Maximize2, Pause, Plus, Settings, Trash2 } from 'lucide-react'
import { useNavigate } from 'react-router'
import { errorMessage } from '../api/client'
import { useDeleteProject, useProjects, useProjectSummaries } from '../api/queries'
import { useRouterLink } from '../app/routerLink'
import type { Project, StatusCounts } from '../bindings'
import { Badge } from '../components/ui/Badge'
import { Button } from '../components/ui/Button'
import { ContextMenu, menuPoint } from '../components/ui/ContextMenu'
import type { ContextMenuPoint } from '../components/ui/ContextMenu'
import { Dialog } from '../components/ui/Dialog'
import { Skeleton } from '../components/ui/Loading'
import { useToast } from '../components/ui/Toast'
import { NewProjectDialog } from './NewProjectDialog'
import { Page, PageHeader } from './Page'

export function ProjectsPage() {
  const projects = useProjects()
  const summaries = useProjectSummaries()
  const remove = useDeleteProject()
  const toast = useToast()
  const [creating, setCreating] = useState(false)
  // The tile whose right click menu is open, and where.
  const [menu, setMenu] = useState<{ project: Project; at: ContextMenuPoint } | null>(null)
  // A project picked for Delete from its menu, waiting on the confirm.
  const [deleting, setDeleting] = useState<Project | null>(null)
  const navigate = useNavigate()

  const countsFor = (id: string) => summaries.data?.find((s) => s.projectId === id)?.counts

  return (
    <Page>
      <PageHeader
        title="Projects"
        actions={
          <Button variant="primary" icon={Plus} onClick={() => setCreating(true)}>
            New project
          </Button>
        }
      />

      {projects.isPending ? (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-36" />
          ))}
        </div>
      ) : projects.data?.length === 0 ? (
        <EmptyProjects onCreate={() => setCreating(true)} />
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {projects.data?.map((p, i) => (
            <ProjectTile
              key={p.id}
              project={p}
              counts={countsFor(p.id)}
              style={{ animationDelay: `${i * 30}ms` }}
              onMenu={(at) => setMenu({ project: p, at })}
            />
          ))}
        </div>
      )}

      <NewProjectDialog
        open={creating}
        onClose={() => setCreating(false)}
        onCreated={(p) => {
          setCreating(false)
          navigate(`/projects/${p.id}`)
        }}
      />

      <ContextMenu
        at={menu?.at ?? null}
        onClose={() => setMenu(null)}
        aria-label="Project actions"
        items={
          menu
            ? [
                { label: 'Open', icon: Maximize2, onSelect: () => navigate(`/projects/${menu.project.id}`) },
                { label: 'Settings', icon: Settings, onSelect: () => navigate(`/projects/${menu.project.id}/settings`) },
                'separator',
                { label: 'Delete', icon: Trash2, destructive: true, onSelect: () => setDeleting(menu.project) },
              ]
            : []
        }
      />

      {/* The same confirm as Delete project in the project's settings. */}
      <Dialog
        open={deleting !== null}
        onClose={() => setDeleting(null)}
        title={`Delete ${deleting?.name ?? 'project'}?`}
        description="This can't be undone. The repository is untouched."
        footer={
          <>
            <Button variant="ghost" onClick={() => setDeleting(null)}>
              Cancel
            </Button>
            <Button
              variant="danger"
              icon={Trash2}
              loading={remove.isPending}
              onClick={() => {
                if (!deleting) return
                const project = deleting
                remove.mutate(project.id, {
                  onSuccess: () => toast.show(`${project.name} deleted.`),
                  onError: (e) => toast.error(errorMessage(e)),
                  onSettled: () => setDeleting(null),
                })
              }}
            >
              Delete project
            </Button>
          </>
        }
      />
    </Page>
  )
}

function ProjectTile({
  project,
  counts,
  style,
  onMenu,
}: {
  project: Project
  counts?: StatusCounts
  style?: React.CSSProperties
  /** Right click (or the menu key): open the tile's menu here. */
  onMenu: (at: ContextMenuPoint) => void
}) {
  const total = counts ? Object.values(counts).reduce((a, b) => a + b, 0) : 0
  const attention = (counts?.needsInput ?? 0) + (counts?.review ?? 0)

  return (
    <a
      {...useRouterLink(`/projects/${project.id}`)}
      style={style}
      onContextMenu={(e) => {
        e.preventDefault()
        onMenu(menuPoint(e))
      }}
      className="fade-in group relative flex flex-col border border-line bg-canvas/60 p-5 transition-colors duration-200 hover:border-line-strong hover:bg-raised/60"
    >
      {/* The house tile sweep: a sliver at rest, the full width on hover. */}
      <span
        aria-hidden="true"
        className="absolute -top-px left-0 h-0.5 w-1 bg-accent transition-[width] duration-300 ease-out group-hover:w-full"
      />
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="font-mono text-[11px] tracking-wider text-fg-faint">{project.key}</p>
          <h2 className="heading truncate text-lg text-fg">{project.name}</h2>
        </div>
        {!project.active && (
          <Badge icon={Pause} tone="neutral">
            Paused
          </Badge>
        )}
      </div>
      <p className="mt-1 flex items-center gap-1.5 truncate text-xs text-fg-faint" title={project.repoPath}>
        <FolderGit2 size={12} strokeWidth={1.75} aria-hidden="true" className="shrink-0" />
        <span className="truncate">{project.repoPath}</span>
      </p>

      <div className="mt-5 flex items-end justify-between gap-3">
        <div className="flex flex-wrap gap-1">
          {(counts?.running ?? 0) > 0 && <Badge tone="accent">{counts!.running} running</Badge>}
          {attention > 0 && <Badge tone="warn">{attention} need you</Badge>}
          {(counts?.queued ?? 0) > 0 && <Badge>{counts!.queued} queued</Badge>}
        </div>
        <p className="shrink-0 font-mono text-[11px] text-fg-faint">
          {counts?.done ?? 0} / {total} done
        </p>
      </div>
    </a>
  )
}

function EmptyProjects({ onCreate }: { onCreate: () => void }) {
  return (
    <div className="flex flex-col items-center border border-dashed border-line bg-canvas/80 px-6 py-16 text-center backdrop-blur-md">
      <FolderGit2 size={28} strokeWidth={1.25} aria-hidden="true" className="text-fg-faint" />
      <h2 className="heading mt-4 text-lg text-fg">No projects yet</h2>
      <Button variant="primary" icon={Plus} className="mt-6" onClick={onCreate}>
        New project
      </Button>
    </div>
  )
}
