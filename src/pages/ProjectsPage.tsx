import { useState } from 'react'
import {
  Ellipsis,
  Eye,
  FolderGit2,
  Gamepad2,
  Globe,
  FolderOpen,
  LoaderCircle,
  Maximize2,
  MessageCircleQuestion,
  Pause,
  Pencil,
  Plus,
  Settings,
  SquareTerminal,
  Star,
  Trash2,
} from 'lucide-react'
import { revealItemInDir } from '@tauri-apps/plugin-opener'
import { useNavigate } from 'react-router'
import { errorMessage, unwrap } from '../api/client'
import { useDeleteProject, useProjects, useProjectSummaries, useUpdateProject } from '../api/queries'
import { useRouterLink } from '../app/routerLink'
import { commands } from '../bindings'
import type { Project, ProjectSummary, ProjectType, StatusCounts } from '../bindings'
import { formatAgo } from '../components/agent/format'
import { Badge } from '../components/ui/Badge'
import { Button } from '../components/ui/Button'
import { ContextMenu, menuPoint } from '../components/ui/ContextMenu'
import type { ContextMenuPoint } from '../components/ui/ContextMenu'
import { Dialog } from '../components/ui/Dialog'
import { IconButton } from '../components/ui/IconButton'
import { Skeleton } from '../components/ui/Loading'
import { TextField } from '../components/ui/TextField'
import { useToast } from '../components/ui/Toast'
import { cx } from '../lib/cx'
import { NewProjectDialog } from './NewProjectDialog'
import { Page, PageHeader } from './Page'

export function ProjectsPage() {
  const projects = useProjects()
  const summaries = useProjectSummaries()
  const remove = useDeleteProject()
  const toast = useToast()
  const [creating, setCreating] = useState(false)
  // The row whose menu is open, and where.
  const [menu, setMenu] = useState<{ project: Project; at: ContextMenuPoint } | null>(null)
  // A project picked for Rename from its menu.
  const [renaming, setRenaming] = useState<Project | null>(null)
  // A project picked for Delete from its menu, waiting on the confirm.
  const [deleting, setDeleting] = useState<Project | null>(null)
  const navigate = useNavigate()

  const summaryFor = (id: string) => summaries.data?.find((s) => s.projectId === id)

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
        <div className="flex flex-col gap-2">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-20" />
          ))}
        </div>
      ) : projects.data?.length === 0 ? (
        <EmptyProjects onCreate={() => setCreating(true)} />
      ) : (
        <div className="flex flex-col gap-2">
          {/* Favourites first; the rest keep the backend's order. */}
          {[...(projects.data ?? [])].sort((a, b) => Number(b.favourite) - Number(a.favourite)).map((p, i) => (
            <ProjectRow
              key={p.id}
              project={p}
              summary={summaryFor(p.id)}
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
                {
                  label: 'Show in File Explorer',
                  icon: FolderOpen,
                  onSelect: () => revealItemInDir(menu.project.repoPath).catch((e) => toast.error(errorMessage(e))),
                },
                {
                  label: 'Open in terminal',
                  icon: SquareTerminal,
                  onSelect: () => unwrap(commands.openInTerminal(menu.project.id)).catch((e) => toast.error(errorMessage(e))),
                },
                { label: 'Rename', icon: Pencil, onSelect: () => setRenaming(menu.project) },
                { label: 'Settings', icon: Settings, onSelect: () => navigate(`/projects/${menu.project.id}/settings`) },
                'separator',
                { label: 'Delete', icon: Trash2, destructive: true, onSelect: () => setDeleting(menu.project) },
              ]
            : []
        }
      />

      <RenameDialog project={renaming} onClose={() => setRenaming(null)} />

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

function ProjectRow({
  project,
  summary,
  style,
  onMenu,
}: {
  project: Project
  summary?: ProjectSummary
  style?: React.CSSProperties
  /** Right click, the menu key or the 3-dot button: open the row's menu here. */
  onMenu: (at: ContextMenuPoint) => void
}) {
  const update = useUpdateProject(project.id)
  const toast = useToast()
  const counts = summary?.counts
  const lastActivity = Math.max(project.updatedAt, summary?.lastActivity ?? 0)

  return (
    <div
      style={style}
      onContextMenu={(e) => {
        e.preventDefault()
        onMenu(menuPoint(e))
      }}
      className="fade-in group relative flex h-20 items-stretch border border-line bg-canvas/60 transition-colors duration-200 hover:border-line-strong hover:bg-raised/60"
    >
      {/* The house tile sweep: a sliver at rest, the full width on hover. */}
      <span
        aria-hidden="true"
        className="absolute -top-px left-0 h-0.5 w-1 bg-accent transition-[width] duration-300 ease-out group-hover:w-full"
      />
      <div className="flex w-12 shrink-0 items-center justify-center">
        <IconButton
          label={`Favourite ${project.name}`}
          icon={Star}
          variant="bare"
          size="sm"
          active={project.favourite}
          className={project.favourite ? '[&_svg]:fill-current' : undefined}
          onClick={() =>
            update.mutate({ favourite: !project.favourite }, { onError: (e) => toast.error(errorMessage(e)) })
          }
        />
      </div>
      <a {...useRouterLink(`/projects/${project.id}`)} className="flex min-w-0 flex-1 items-center gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <h2 className="heading truncate text-lg text-fg">{project.name}</h2>
            {summary?.projectType && <TypeBadge type={summary.projectType} />}
          </div>
          <p className="mt-0.5 truncate text-xs text-fg-faint" title={project.repoPath}>
            {project.repoPath}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-3">
          <StatusIcons counts={counts} paused={!project.active} />
          <time
            dateTime={new Date(lastActivity).toISOString()}
            title={new Date(lastActivity).toLocaleString()}
            className="w-20 text-right font-mono text-[11px] text-fg-faint"
          >
            {formatAgo(lastActivity)}
          </time>
        </div>
      </a>
      <div className="flex w-12 shrink-0 items-center justify-center">
        <IconButton
          label={`Actions for ${project.name}`}
          icon={Ellipsis}
          variant="bare"
          size="sm"
          onClick={(e) => {
            const r = e.currentTarget.getBoundingClientRect()
            onMenu({ x: r.left, y: r.bottom })
          }}
        />
      </div>
    </div>
  )
}

const projectTypes: Record<ProjectType, { label: string; icon: typeof Globe }> = {
  web: { label: 'Web', icon: Globe },
  unity: { label: 'Unity', icon: Gamepad2 },
}

function TypeBadge({ type }: { type: ProjectType }) {
  const { label, icon } = projectTypes[type]
  return (
    <Badge icon={icon} className="shrink-0">
      {label}
    </Badge>
  )
}

/** What needs a glance: running agents, cards waiting on an answer or a review, a paused project. */
function StatusIcons({ counts, paused }: { counts?: StatusCounts; paused: boolean }) {
  const running = counts?.running ?? 0
  const needsInput = counts?.needsInput ?? 0
  const review = counts?.review ?? 0
  return (
    <div className="flex items-center gap-2.5">
      {paused && <StatusIcon icon={Pause} label="Paused" className="text-fg-faint" />}
      {review > 0 && <StatusIcon icon={Eye} label={`${review} in review`} count={review} className="text-fg-muted" />}
      {needsInput > 0 && (
        <StatusIcon icon={MessageCircleQuestion} label={`${needsInput} need input`} count={needsInput} className="text-warn" />
      )}
      {running > 0 && (
        <StatusIcon icon={LoaderCircle} label={`${running} running`} count={running} className="text-accent" spin />
      )}
    </div>
  )
}

function StatusIcon({
  icon: Icon,
  label,
  count,
  className,
  spin = false,
}: {
  icon: React.ComponentType<{ size?: number; strokeWidth?: number; className?: string }>
  label: string
  count?: number
  className: string
  spin?: boolean
}) {
  return (
    <span role="img" aria-label={label} title={label} className={cx('flex items-center gap-1', className)}>
      <Icon size={16} strokeWidth={1.75} className={spin ? 'animate-spin' : undefined} />
      {count !== undefined && <span className="font-mono text-[11px]">{count}</span>}
    </span>
  )
}

/** Set a project's display name. */
function RenameDialog({ project, onClose }: { project: Project | null; onClose: () => void }) {
  const update = useUpdateProject(project?.id ?? '')
  const toast = useToast()
  const [name, setName] = useState('')
  const [shown, setShown] = useState<Project | null>(null)
  // Start from the current name each time it opens.
  if (project !== shown) {
    setShown(project)
    if (project) setName(project.name)
  }
  const trimmed = name.trim()

  function save() {
    if (!project || !trimmed) return
    if (trimmed === project.name) return onClose()
    update.mutate(
      { name: trimmed },
      {
        onSuccess: onClose,
        onError: (e) => toast.error(`Couldn’t rename: ${errorMessage(e)}`),
      },
    )
  }

  return (
    <Dialog
      open={project !== null}
      onClose={onClose}
      title="Rename project"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" loading={update.isPending} disabled={!trimmed} onClick={save}>
            Rename
          </Button>
        </>
      }
    >
      <form
        onSubmit={(e) => {
          e.preventDefault()
          save()
        }}
      >
        <TextField label="Name" value={name} onChange={setName} autoFocus />
      </form>
    </Dialog>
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
