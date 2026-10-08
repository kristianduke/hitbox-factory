import { useState } from 'react'
import { FolderOpen, Gamepad2, Lock, Search } from 'lucide-react'
import { open as openDialog } from '@tauri-apps/plugin-dialog'
import { ApiError, errorMessage } from '../api/client'
import { parseRepo, useGithubClone, useGithubRepos, useGithubStatus } from '../api/github'
import { useCreateProject, useInitRepo, useInspectRepo } from '../api/queries'
import type { GithubRepo, Project, RepoInfo } from '../bindings'
import { GithubMark } from '../components/brand/GithubMark'
import { Badge } from '../components/ui/Badge'
import { Dialog } from '../components/ui/Dialog'
import { Button } from '../components/ui/Button'
import { Skeleton } from '../components/ui/Loading'
import { Overlay } from '../components/ui/Overlay'
import { Segmented } from '../components/ui/Segmented'
import { SelectField } from '../components/ui/SelectField'
import { TextField } from '../components/ui/TextField'
import { cx } from '../lib/cx'
import { GithubAccount } from './GithubAccount'

type Source = 'local' | 'github'

/**
 * Create a project from a repository, a folder on disk, or one cloned from
 * GitHub. Once there's a repository, the rest is filled in from it: name from
 * the folder, key from the name, base branch from what's checked out.
 */
export function NewProjectDialog({
  open,
  onClose,
  onCreated,
}: {
  open: boolean
  onClose: () => void
  onCreated: (project: Project) => void
}) {
  if (!open) return null
  return <Form onClose={onClose} onCreated={onCreated} />
}

const CLONE_PARENT_KEY = 'hitbox-factory.clone-parent'

function loadParent(): string {
  try {
    return localStorage.getItem(CLONE_PARENT_KEY) ?? ''
  } catch {
    return ''
  }
}

function Form({ onClose, onCreated }: { onClose: () => void; onCreated: (p: Project) => void }) {
  const inspect = useInspectRepo()
  const create = useCreateProject()
  const clone = useGithubClone()
  const init = useInitRepo()
  // A chosen folder with no repository: offer to make one.
  const [noRepo, setNoRepo] = useState<string | null>(null)
  const [source, setSource] = useState<Source>('local')
  const [repo, setRepo] = useState<RepoInfo | null>(null)
  const [path, setPath] = useState('')
  const [name, setName] = useState('')
  const [key, setKey] = useState('')
  const [keyTouched, setKeyTouched] = useState(false)
  const [branch, setBranch] = useState('')
  // Cloning: which repository, and the folder its clone goes in.
  const [remote, setRemote] = useState<string | null>(null)
  const [parent, setParent] = useState(loadParent)

  async function choose(dir: string) {
    setPath(dir)
    try {
      applyRepo(await inspect.mutateAsync(dir))
    } catch (e) {
      setRepo(null)
      if (e instanceof ApiError && e.kind === 'not_a_repo') setNoRepo(dir)
    }
  }

  /** A repository is in hand: fill in the rest from it. */
  function applyRepo(info: RepoInfo) {
    setRepo(info)
    setPath(info.path)
    const folder = info.path.split(/[\\/]/).filter(Boolean).pop() ?? ''
    if (!name) {
      setName(folder)
      if (!keyTouched) setKey(keyFrom(folder))
    }
    setBranch(info.currentBranch ?? info.branches[0] ?? 'main')
  }

  async function browse() {
    const dir = await openDialog({ directory: true, title: 'Choose the project’s repository folder' })
    if (typeof dir === 'string') void choose(dir)
  }

  function runClone() {
    if (!remote) return
    try {
      localStorage.setItem(CLONE_PARENT_KEY, parent)
    } catch {
      // a convenience; fine without it
    }
    clone.mutate({ repo: remote, parent }, { onSuccess: (dir) => void choose(dir) })
  }

  const branchOptions = Array.from(new Set([branch, ...(repo?.branches ?? [])].filter(Boolean))).map((b) => ({
    value: b,
    label: b,
  }))

  const canCreate = repo && name.trim() && key.trim() && branch && !create.isPending
  // Cloning comes first; once cloned it's an ordinary repository.
  const cloning = source === 'github' && !repo

  return (
    <Overlay
      open
      onClose={onClose}
      title="New project"
      description="One git repository, one branch per card."
      size="sm"
      dismissible={!clone.isPending}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={clone.isPending}>
            Cancel
          </Button>
          {cloning ? (
            <Button variant="primary" icon={GithubMark} disabled={!remote || !parent.trim()} loading={clone.isPending} onClick={runClone}>
              Clone
            </Button>
          ) : (
            <Button
              variant="primary"
              disabled={!canCreate}
              loading={create.isPending}
              onClick={() => create.mutate({ name, key, repoPath: path, baseBranch: branch }, { onSuccess: onCreated })}
            >
              Create project
            </Button>
          )}
        </>
      }
    >
      {!(source === 'github' && repo) && (
        <Segmented
          label="Where the repository comes from"
          value={source}
          onChange={setSource}
          options={[
            { value: 'local', label: 'Local folder', icon: FolderOpen },
            { value: 'github', label: 'Clone from GitHub', icon: GithubMark },
          ]}
        />
      )}

      {source === 'local' ? (
        <TextField
          label="Repository folder"
          value={path}
          onChange={setPath}
          onBlur={() => path && path !== repo?.path && void choose(path)}
          placeholder="C:\Projects\MyGame"
          error={inspect.isError ? errorMessage(inspect.error) : undefined}
          hint={repo ? <RepoFound repo={repo} /> : 'Any folder inside a git repository.'}
          labelAccessory={
            <Button size="sm" variant="ghost" icon={FolderOpen} onClick={() => void browse()} notch="none">
              Browse…
            </Button>
          }
        />
      ) : repo ? (
        <div className="flex flex-col gap-1">
          <p className="text-xs text-fg-muted">
            Cloned <span className="font-mono text-fg">{remote}</span> into
          </p>
          <p className="truncate font-mono text-xs text-fg-secondary" title={repo.path}>
            {repo.path}
          </p>
          <RepoFound repo={repo} />
        </div>
      ) : (
        <ClonePicker
          selected={remote}
          onSelect={setRemote}
          parent={parent}
          onParent={setParent}
          error={clone.isError ? errorMessage(clone.error) : inspect.isError ? errorMessage(inspect.error) : undefined}
        />
      )}

      {repo && (
        <div className="fade-in flex flex-col gap-5">
          <div className="grid grid-cols-[1fr_7rem] gap-3">
            <TextField label="Name" value={name} onChange={setName} />
            <TextField
              label="Key"
              value={key}
              onChange={(v) => {
                setKeyTouched(true)
                setKey(v.toUpperCase())
              }}
              maxLength={6}
              className="[&_input]:font-mono"
              hint={`${key || 'XX'}-1`}
            />
          </div>
          <SelectField
            label="Base branch"
            value={branch}
            onChange={setBranch}
            options={branchOptions}
            hint="Cards branch from here and merge back on approval."
          />
          {create.isError && <p className="text-xs text-danger">{errorMessage(create.error)}</p>}
        </div>
      )}

      <Dialog
        open={!!noRepo}
        onClose={() => setNoRepo(null)}
        title="Not a git repository"
        description="Create one here? The folder's current contents become the first commit."
        footer={
          <>
            <Button variant="ghost" onClick={() => setNoRepo(null)} disabled={init.isPending}>
              Cancel
            </Button>
            <Button
              variant="primary"
              loading={init.isPending}
              onClick={() =>
                init.mutate(noRepo!, {
                  onSuccess: (info) => {
                    setNoRepo(null)
                    inspect.reset()
                    applyRepo(info)
                  },
                })
              }
            >
              Create repository
            </Button>
          </>
        }
      >
        <p className="truncate font-mono text-xs text-fg-secondary" title={noRepo ?? ''}>
          {noRepo}
        </p>
        {init.isError && <p className="text-xs text-danger">{errorMessage(init.error)}</p>}
      </Dialog>
    </Overlay>
  )
}

function RepoFound({ repo }: { repo: RepoInfo }) {
  return (
    <span className="flex items-center gap-2 text-xs text-fg-faint">
      Git repository found.
      {repo.isUnity && (
        <Badge tone="accent" icon={Gamepad2}>
          Unity
        </Badge>
      )}
    </span>
  )
}

/**
 * Pick a repository to clone: the account's own (searchable), or any
 * `owner/name` or GitHub URL typed in. Then the folder the clone goes in.
 */
function ClonePicker({
  selected,
  onSelect,
  parent,
  onParent,
  error,
}: {
  selected: string | null
  onSelect: (repo: string | null) => void
  parent: string
  onParent: (dir: string) => void
  error?: string
}) {
  const status = useGithubStatus()
  const signedIn = !!status.data?.login
  const repos = useGithubRepos(signedIn)
  const [query, setQuery] = useState('')

  if (!signedIn) return <GithubAccount compact />

  const q = query.trim().toLowerCase()
  const typed = parseRepo(query)
  const matches = (repos.data ?? []).filter((r) => !q || r.fullName.toLowerCase().includes(q) || r.description.toLowerCase().includes(q))
  const folder = selected?.split('/')[1]

  return (
    <div className="flex flex-col gap-5">
      <GithubAccount compact />
      <div className="flex flex-col gap-2">
        <TextField
          label="Repository"
          value={query}
          onChange={(v) => {
            setQuery(v)
            const parsed = parseRepo(v)
            // A pasted URL or owner/name picks itself.
            if (parsed && (v.includes('/') || v.includes(':'))) onSelect(parsed)
          }}
          placeholder="Search, or paste owner/name or a GitHub URL"
          labelAccessory={<Search size={12} strokeWidth={1.75} aria-hidden="true" className="text-fg-faint" />}
        />
        <div role="listbox" aria-label="Your repositories" className="max-h-56 overflow-y-auto border border-line bg-canvas/40">
          {repos.isPending ? (
            <div className="flex flex-col gap-px p-1">
              {[0, 1, 2].map((i) => (
                <Skeleton key={i} className="h-10" />
              ))}
            </div>
          ) : repos.isError ? (
            <p className="p-3 text-xs text-danger">{errorMessage(repos.error)}</p>
          ) : matches.length === 0 ? (
            <p className="p-3 text-xs text-fg-faint">
              {typed ? (
                <>
                  Not one of yours. <span className="font-mono text-fg-secondary">{typed}</span> will be cloned if you have access.
                </>
              ) : (
                'No repositories match.'
              )}
            </p>
          ) : (
            matches.map((r) => <RepoRow key={r.fullName} repo={r} selected={r.fullName === selected} onSelect={() => onSelect(r.fullName)} />)
          )}
        </div>
      </div>
      <TextField
        label="Clone into"
        value={parent}
        onChange={onParent}
        placeholder="C:\Projects"
        error={error}
        hint={folder && parent ? `Creates ${parent.replace(/[\\/]+$/, '')}\\${folder}` : 'Parent folder for the clone.'}
        labelAccessory={
          <Button
            size="sm"
            variant="ghost"
            icon={FolderOpen}
            notch="none"
            onClick={async () => {
              const dir = await openDialog({ directory: true, title: 'Choose where to clone it' })
              if (typeof dir === 'string') onParent(dir)
            }}
          >
            Browse…
          </Button>
        }
      />
    </div>
  )
}

function RepoRow({ repo, selected, onSelect }: { repo: GithubRepo; selected: boolean; onSelect: () => void }) {
  return (
    <button
      type="button"
      role="option"
      aria-selected={selected}
      onClick={onSelect}
      className={cx(
        'flex w-full flex-col items-start gap-0.5 border-l-2 px-3 py-2 text-left transition',
        selected ? 'border-accent bg-fill-hover' : 'border-transparent hover:bg-fill',
      )}
    >
      <span className="flex w-full items-center gap-2 text-sm text-fg">
        <span className="truncate">{repo.fullName}</span>
        {repo.private && <Lock size={11} strokeWidth={1.75} aria-label="Private" className="shrink-0 text-fg-faint" />}
        <span className="ml-auto shrink-0 font-mono text-[10px] text-fg-faint">{repo.updatedAt.slice(0, 10)}</span>
      </span>
      {repo.description && <span className="line-clamp-1 text-xs text-fg-muted">{repo.description}</span>}
    </button>
  )
}

/** "Street Fighter Tools" → "SFT"; "hitbox" → "HIT". */
function keyFrom(name: string): string {
  const words = name.split(/[^A-Za-z0-9]+|(?<=[a-z])(?=[A-Z])/).filter(Boolean)
  const key = words.length > 1 ? words.map((w) => w[0]).join('') : (words[0] ?? '').slice(0, 3)
  return key.toUpperCase().slice(0, 6).padEnd(2, 'X')
}
