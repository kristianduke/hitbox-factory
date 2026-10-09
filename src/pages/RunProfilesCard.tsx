import { useState } from 'react'
import { Pencil, Plus, Sparkles, Trash2 } from 'lucide-react'
import { errorMessage } from '../api/client'
import {
  envFromText,
  envToText,
  linesFromText,
  profileSummary,
  stepProblems,
  useDeleteRunProfile,
  useRunProfiles,
  useSaveRunProfile,
} from '../api/profiles'
import type { RunProfile, RunProfileInput } from '../bindings'
import { Button } from '../components/ui/Button'
import { Card } from '../components/ui/Card'
import { ContextMenu, menuPoint } from '../components/ui/ContextMenu'
import type { ContextMenuPoint } from '../components/ui/ContextMenu'
import { Dialog } from '../components/ui/Dialog'
import { IconButton } from '../components/ui/IconButton'
import { Spinner } from '../components/ui/Loading'
import { StepEditor, stepDraft, stepOf } from '../components/run/StepEditor'
import type { StepDraft } from '../components/run/StepEditor'
import { Overlay } from '../components/ui/Overlay'
import { TextAreaField } from '../components/ui/TextAreaField'
import { TextField } from '../components/ui/TextField'
import { useToast } from '../components/ui/Toast'
import { ProfileMakerDialog } from './ProfileMakerDialog'

/**
 * The project's run profiles: commands that run a card's work from its
 * worktree. Saved one at a time from their own editor, apart from the
 * project form's Save. The Profile Maker drafts one into the editor.
 */
export function RunProfilesCard({ projectId }: { projectId: string }) {
  const profiles = useRunProfiles(projectId)
  const remove = useDeleteRunProfile(projectId)
  const toast = useToast()
  // null: closed; 'new': adding; a profile: editing it.
  const [editing, setEditing] = useState<RunProfile | 'new' | null>(null)
  const [making, setMaking] = useState(false)
  // The Profile Maker's draft, open in the editor until saved or dropped.
  const [drafted, setDrafted] = useState<RunProfileInput | null>(null)
  const [deleting, setDeleting] = useState<RunProfile | null>(null)
  // The profile whose right click menu is open, and where.
  const [menu, setMenu] = useState<{ id: string; at: ContextMenuPoint } | null>(null)
  const list = profiles.data ?? []
  // Gone while its menu was open: the menu goes too.
  const menuProfile = menu ? list.find((p) => p.id === menu.id) : undefined

  return (
    <Card
      title="Run profiles"
      description="Run a card's work from its worktree, like a dev server or the game. Each run gets a free port as $PORT."
      actions={
        <>
          <Button size="sm" variant="accent" icon={Sparkles} onClick={() => setMaking(true)}>
            Draft profile
          </Button>
          <Button size="sm" icon={Plus} onClick={() => setEditing('new')}>
            Add profile
          </Button>
        </>
      }
    >
      {profiles.isPending ? (
        <Spinner />
      ) : list.length === 0 ? (
        <p className="text-xs text-fg-muted">No run profiles yet. Add one to try a card's work without switching branches.</p>
      ) : (
        <ul className="flex flex-col" aria-label="Run profiles">
          {list.map((p) => (
            <li
              key={p.id}
              className="flex items-start gap-3 border-b border-line py-3 first:pt-0 last:border-b-0 last:pb-0"
              onContextMenu={(e) => {
                e.preventDefault()
                setMenu({ id: p.id, at: menuPoint(e) })
              }}
            >
              <div className="min-w-0 flex-1">
                <p className="text-sm text-fg">{p.name}</p>
                <p className="mt-0.5 truncate font-mono text-xs text-fg-secondary">{profileSummary(p)}</p>
                <p className="mt-1 flex flex-wrap gap-x-3 text-[11px] text-fg-faint">
                  <span>in {p.workingDir || 'the repository root'}</span>
                  {p.setupCommand && (
                    <span>
                      setup <span className="font-mono">{p.setupCommand}</span>
                    </span>
                  )}
                  {p.copyFiles.length > 0 && (
                    <span>
                      copies {p.copyFiles.length} file{p.copyFiles.length === 1 ? '' : 's'}
                    </span>
                  )}
                  {p.url && <span className="font-mono">{p.url}</span>}
                </p>
              </div>
              <div className="flex shrink-0 gap-1">
                <IconButton label={`Edit ${p.name}`} icon={Pencil} variant="bare" size="sm" onClick={() => setEditing(p)} />
                <IconButton label={`Delete ${p.name}`} icon={Trash2} variant="bare" size="sm" onClick={() => setDeleting(p)} />
              </div>
            </li>
          ))}
        </ul>
      )}

      <ContextMenu
        at={menuProfile ? menu!.at : null}
        onClose={() => setMenu(null)}
        aria-label="Profile actions"
        items={
          menuProfile
            ? [
                { label: 'Edit', icon: Pencil, onSelect: () => setEditing(menuProfile) },
                'separator',
                { label: 'Delete', icon: Trash2, destructive: true, onSelect: () => setDeleting(menuProfile) },
              ]
            : []
        }
      />

      {editing !== null && (
        <RunProfileEditor
          projectId={projectId}
          profile={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
        />
      )}

      <ProfileMakerDialog
        projectId={projectId}
        open={making}
        onClose={() => setMaking(false)}
        onDrafted={(d) => {
          setMaking(false)
          setDrafted(d)
        }}
      />
      {drafted !== null && (
        <RunProfileEditor projectId={projectId} profile={null} draft={drafted} onClose={() => setDrafted(null)} />
      )}

      <Dialog
        open={deleting !== null}
        onClose={() => setDeleting(null)}
        title={`Delete ${deleting?.name ?? 'profile'}?`}
        description="Anything running from it is stopped."
        footer={
          <>
            <Button variant="ghost" onClick={() => setDeleting(null)}>
              Cancel
            </Button>
            <Button
              variant="danger"
              icon={Trash2}
              loading={remove.isPending}
              onClick={() =>
                deleting &&
                remove.mutate(deleting.id, {
                  onSuccess: () => {
                    toast.success(`${deleting.name} deleted.`)
                    setDeleting(null)
                  },
                  onError: (e) => toast.error(`Couldn’t delete: ${errorMessage(e)}`),
                })
              }
            >
              Delete profile
            </Button>
          </>
        }
      />
    </Card>
  )
}

interface Draft {
  name: string
  steps: StepDraft[]
  workingDir: string
  url: string
  setupCommand: string
  env: string
  copyFiles: string
}

function draftOf(p: RunProfile | RunProfileInput | null): Draft {
  return {
    name: p?.name ?? '',
    steps: (p?.steps ?? [{ kind: 'command', name: 'run', command: '' }]).map(stepDraft),
    workingDir: p?.workingDir ?? '',
    url: p?.url ?? '',
    setupCommand: p?.setupCommand ?? '',
    env: envToText(p?.env ?? []),
    copyFiles: (p?.copyFiles ?? []).join('\n'),
  }
}

function RunProfileEditor({
  projectId,
  profile,
  draft,
  onClose,
}: {
  projectId: string
  profile: RunProfile | null
  /** The Profile Maker's draft, to start a new profile from. */
  draft?: RunProfileInput
  onClose: () => void
}) {
  const save = useSaveRunProfile(projectId)
  const toast = useToast()
  const saved = draftOf(profile)
  const [d, setD] = useState<Draft>(() => (draft ? draftOf(draft) : saved))
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setD((x) => ({ ...x, [k]: v }))
  // A draft isn't saved yet, so it counts as changes. Step keys aren't.
  const plain = (x: Draft) => JSON.stringify({ ...x, steps: x.steps.map(stepOf) })
  const dirty = plain(d) !== plain(saved)
  const steps = d.steps.map(stepOf)
  const ready = !!d.name.trim() && stepProblems(steps).every((p) => !p.name && !p.command)

  function submit() {
    save.mutate(
      {
        id: profile?.id,
        input: {
          name: d.name,
          steps,
          workingDir: d.workingDir,
          url: d.url.trim() || null,
          setupCommand: d.setupCommand.trim() || null,
          env: envFromText(d.env),
          copyFiles: linesFromText(d.copyFiles),
        },
      },
      {
        onSuccess: (p) => {
          toast.success(profile ? `${p.name} saved.` : `${p.name} added.`)
          onClose()
        },
        onError: (e) => toast.error(`Couldn’t save: ${errorMessage(e)}`),
      },
    )
  }

  return (
    <Overlay
      open
      onClose={onClose}
      title={profile ? `Edit ${profile.name}` : 'New run profile'}
      description={draft ? 'Drafted from the repository. Check it, then add it.' : undefined}
      dismissible={!dirty}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="primary"
            loading={save.isPending}
            disabled={!ready}
            onClick={submit}
          >
            {profile ? 'Save profile' : 'Add profile'}
          </Button>
        </>
      }
    >
      <form
        className="flex flex-col gap-5"
        onSubmit={(e) => {
          e.preventDefault()
          if (ready) submit()
        }}
      >
        <TextField label="Name" value={d.name} onChange={(v) => set('name', v)} placeholder="Dev server" autoFocus />
        <StepEditor steps={d.steps} onChange={(v) => set('steps', v)} />
        <div className="grid gap-3 sm:grid-cols-2">
          <TextField
            label="Working folder"
            value={d.workingDir}
            onChange={(v) => set('workingDir', v)}
            placeholder="Repository root"
            className="[&_input]:font-mono"
            hint="Relative to the repository root."
          />
          <TextField
            label="URL"
            value={d.url}
            onChange={(v) => set('url', v)}
            placeholder="http://localhost:$PORT"
            className="[&_input]:font-mono"
            hint="Opened in your browser once it's up."
          />
        </div>
        <TextField
          label="Setup command"
          value={d.setupCommand}
          onChange={(v) => set('setupCommand', v)}
          placeholder="npm install"
          className="[&_input]:font-mono"
          hint="Runs once in each worktree, before its first run."
        />
        <TextAreaField
          label="Environment variables"
          value={d.env}
          onChange={(v) => set('env', v)}
          rows={3}
          placeholder="NODE_ENV=development"
          className="[&_textarea]:font-mono"
          hint="One per line, as KEY=value."
        />
        <TextAreaField
          label="Local files to copy"
          value={d.copyFiles}
          onChange={(v) => set('copyFiles', v)}
          rows={2}
          placeholder=".env.local"
          className="[&_textarea]:font-mono"
          hint="Files git ignores, copied from the main folder into the worktree. One per line."
        />
      </form>
    </Overlay>
  )
}
