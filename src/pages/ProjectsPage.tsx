import { useState } from 'react'
import { FolderGit2, Pause, Plus } from 'lucide-react'
import { useNavigate } from 'react-router'
import { useProjects, useProjectSummaries } from '../api/queries'
import { useRouterLink } from '../app/routerLink'
import type { Project, StatusCounts } from '../bindings'
import { Badge } from '../components/ui/Badge'
import { Button } from '../components/ui/Button'
import { Skeleton } from '../components/ui/Loading'
import { NewProjectDialog } from './NewProjectDialog'
import { Page, PageHeader } from './Page'

export function ProjectsPage() {
  const projects = useProjects()
  const summaries = useProjectSummaries()
  const [creating, setCreating] = useState(false)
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
    </Page>
  )
}

function ProjectTile({
  project,
  counts,
  style,
}: {
  project: Project
  counts?: StatusCounts
  style?: React.CSSProperties
}) {
  const total = counts ? Object.values(counts).reduce((a, b) => a + b, 0) : 0
  const attention = (counts?.needsInput ?? 0) + (counts?.review ?? 0)

  return (
    <a
      {...useRouterLink(`/projects/${project.id}`)}
      style={style}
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
