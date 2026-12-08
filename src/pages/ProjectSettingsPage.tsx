import { useState } from 'react'
import { ExternalLink, FolderOpen, Trash2, Upload } from 'lucide-react'
import { openUrl } from '@tauri-apps/plugin-opener'
import { open as openDialog } from '@tauri-apps/plugin-dialog'
import { useNavigate, useParams } from 'react-router'
import { errorMessage } from '../api/client'
import { useLeaveGuard } from '../app/leaveGuard'
import { useDeleteProject, useProject, useUpdateProject } from '../api/queries'
import { useGithubStatus, useProjectRemote, usePublishProject, usePushProject } from '../api/github'
import { useApiKeyStatus, useProjectSpend } from '../api/runs'
import { GithubMark } from '../components/brand/GithubMark'
import { Spinner } from '../components/ui/Loading'
import { formatCost } from '../components/agent/format'
import type { Billing, PermissionMode, Project } from '../bindings'
import { Button } from '../components/ui/Button'
import { Card } from '../components/ui/Card'
import { Dialog } from '../components/ui/Dialog'
import { SelectField } from '../components/ui/SelectField'
import { TagInput } from '../components/ui/TagInput'
import { TextAreaField } from '../components/ui/TextAreaField'
import { TextField } from '../components/ui/TextField'
import { SettingRow, Toggle } from '../components/ui/Toggle'
import { useToast } from '../components/ui/Toast'
import { EFFORTS, MODELS, PERMISSION_MODES } from '../domain'
import { GithubAccount } from './GithubAccount'
import { RunProfilesCard } from './RunProfilesCard'
import { SettingsLayout, SPAN_ALL } from './SettingsLayout'

export function ProjectSettingsPage() {
  const { projectId = '' } = useParams()
  const project = useProject(projectId)
  if (!project.data) return null
  // Keyed: a save that changes the project resets the form to the saved values.
  return <Form key={project.data.updatedAt} project={project.data} />
}

type Draft = Omit<Project, 'id' | 'createdAt' | 'updatedAt'> & { budget: string; concurrent: string }

/** The fields on each tab, to mark the tabs holding unsaved edits. */
const TAB_FIELDS: Record<'general' | 'agents' | 'prompts', (keyof Draft)[]> = {
  general: ['name', 'key', 'repoPath', 'baseBranch', 'active', 'pushAfterMerge'],
  agents: [
    'defaultModel',
    'defaultEffort',
    'concurrent',
    'useWorktrees',
    'cardMakerFolder',
    'permissionMode',
    'allowedTools',
    'mcpConfigPath',
    'billing',
    'budget',
  ],
  prompts: ['brief', 'reviewInstructions'],
}

function Form({ project }: { project: Project }) {
  const update = useUpdateProject(project.id)
  const spend = useProjectSpend(project.id)
  const apiKey = useApiKeyStatus()
  const remove = useDeleteProject()
  const toast = useToast()
  const navigate = useNavigate()
  const initial: Draft = { ...project, budget: project.budgetUsd?.toString() ?? '', concurrent: String(project.maxConcurrent) }
  const [d, setD] = useState<Draft>(initial)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setD((x) => ({ ...x, [k]: v }))
  const dirty = JSON.stringify(d) !== JSON.stringify(initial)
  const tabDirty = (tab: keyof typeof TAB_FIELDS) =>
    TAB_FIELDS[tab].some((k) => JSON.stringify(d[k]) !== JSON.stringify(initial[k]))

  /** Saves every tab; resolves once saved, rejects (having said why) if not. */
  function save() {
    const budget = d.budget.trim() ? Number(d.budget) : null
    return update
      .mutateAsync({
        name: d.name,
        key: d.key,
        repoPath: d.repoPath,
        baseBranch: d.baseBranch,
        billing: d.billing,
        permissionMode: d.permissionMode,
        allowedTools: d.allowedTools,
        defaultModel: d.defaultModel,
        defaultEffort: d.defaultEffort,
        maxConcurrent: Number(d.concurrent) || 1,
        mcpConfigPath: d.mcpConfigPath?.trim() || null,
        brief: d.brief,
        budgetUsd: budget && budget > 0 ? budget : null,
        active: d.active,
        pushAfterMerge: d.pushAfterMerge,
        useWorktrees: d.useWorktrees,
        cardMakerFolder: d.cardMakerFolder,
        reviewInstructions: d.reviewInstructions,
      })
      .then(
        () => toast.success('Project settings saved.'),
        (e) => {
          toast.error(`Couldn’t save: ${errorMessage(e)}`)
          throw e
        },
      )
  }
  const guard = useLeaveGuard({ dirty, save, what: 'project settings' })

  const general = (
    <>
      <Card title="Project">
        <div className="flex flex-col gap-5">
          <div className="grid grid-cols-[1fr_7rem] gap-3">
            <TextField label="Name" value={d.name} onChange={(v) => set('name', v)} />
            <TextField
              label="Key"
              value={d.key}
              onChange={(v) => set('key', v.toUpperCase())}
              maxLength={6}
              className="[&_input]:font-mono"
              hint="Renames every card code."
            />
          </div>
          <TextField
            label="Repository folder"
            value={d.repoPath}
            onChange={(v) => set('repoPath', v)}
            labelAccessory={
              <Button
                size="sm"
                variant="ghost"
                notch="none"
                icon={FolderOpen}
                onClick={async () => {
                  const dir = await openDialog({ directory: true })
                  if (typeof dir === 'string') set('repoPath', dir)
                }}
              >
                Browse…
              </Button>
            }
          />
          <TextField
            label="Base branch"
            value={d.baseBranch}
            onChange={(v) => set('baseBranch', v)}
            hint="Cards branch from here and merge back on approval."
          />
          <SettingRow label="Active" hint="Paused projects start no new agents.">
            <Toggle checked={d.active} onChange={(v) => set('active', v)} label="Project active" />
          </SettingRow>
        </div>
      </Card>

      <RemoteCard
        project={project}
        pushAfterMerge={d.pushAfterMerge}
        onPushAfterMerge={(v) => set('pushAfterMerge', v)}
      />
    </>
  )

  const agents = (
    <>
      <Card title="Agents">
        <div className="flex flex-col gap-5">
          <div className="grid gap-3 sm:grid-cols-3">
            <SelectField label="Default model" value={d.defaultModel} onChange={(v) => set('defaultModel', v)} options={MODELS} />
            <SelectField label="Default effort" value={d.defaultEffort} onChange={(v) => set('defaultEffort', v)} options={EFFORTS} />
            <TextField
              label="Concurrent agents"
              value={d.concurrent}
              onChange={(v) => set('concurrent', v.replace(/\D/g, '').slice(0, 2))}
              inputMode="numeric"
              hint="1–16 at once. Only one in the project folder."
            />
          </div>
          <SettingRow
            label="Use worktrees"
            hint="The default for new cards: each gets its own copy of the repository. Off: they work in the repository folder itself. Each card can override it."
          >
            <Toggle checked={d.useWorktrees} onChange={(v) => set('useWorktrees', v)} label="Use worktrees" />
          </SettingRow>
          <SettingRow
            label="Card Maker can pick the project folder"
            hint="Off: generated cards never suggest the folder. You can still set it on a card."
          >
            <Toggle
              checked={d.cardMakerFolder}
              onChange={(v) => set('cardMakerFolder', v)}
              label="Card Maker can pick the project folder"
            />
          </SettingRow>
          <SelectField
            label="Permissions"
            value={d.permissionMode}
            onChange={(v) => set('permissionMode', v as PermissionMode)}
            options={PERMISSION_MODES}
          />
          {d.permissionMode === 'acceptEdits' && (
            <TagInput
              label="Allowed commands"
              value={d.allowedTools.map((t) => ({ label: t }))}
              onChange={(tags) => set('allowedTools', tags.map((t) => t.label))}
              placeholder="e.g. Bash(dotnet test:*)"
              hint="Claude Code permission rules. Anything else is refused."
            />
          )}
          <TextField
            label="MCP config"
            value={d.mcpConfigPath ?? ''}
            onChange={(v) => set('mcpConfigPath', v)}
            placeholder="Optional path to an MCP servers JSON"
          />
        </div>
      </Card>

      <Card title="Billing">
        <div className="flex flex-col gap-5">
          <SelectField
            label="Runs are billed to"
            value={d.billing}
            onChange={(v) => set('billing', v as Billing)}
            options={[
              { value: 'subscription', label: 'Claude subscription', description: 'The CLI’s own login (Pro / Max). Costs shown are equivalents.' },
              { value: 'api_key', label: 'API key', description: 'An Anthropic API key, kept in the OS keychain. Costs are real spend.' },
            ]}
            hint={
              d.billing === 'api_key'
                ? apiKey.data?.set
                  ? `Uses the key ending ${apiKey.data.hint} (Settings).`
                  : 'No API key set. Add one in Settings.'
                : undefined
            }
          />
          <TextField
            label="Project budget (USD)"
            value={d.budget}
            onChange={(v) => set('budget', v.replace(/[^0-9.]/g, ''))}
            inputMode="decimal"
            placeholder="No limit"
            hint="Total across all runs. Nothing new starts once it's reached."
          />
          <BudgetMeter spent={spend.data ?? 0} budget={project.budgetUsd} />
        </div>
      </Card>

      <div className={SPAN_ALL}>
        <RunProfilesCard projectId={project.id} />
      </div>
    </>
  )

  const prompts = (
    <>
      <Card title="Brief" description="Added to every agent's prompt." className={SPAN_ALL}>
        <TextAreaField
          label="Project brief"
          value={d.brief}
          onChange={(v) => set('brief', v)}
          rows={10}
          placeholder={'A 2D fighting game in Unity 6.\nGameplay code lives in Assets/Scripts/Gameplay.\nUse the new Input System. Prefer ScriptableObjects for data.'}
        />
      </Card>

      <Card title="AI review" description="Added to the reviewer's prompt for cards in Review." className={SPAN_ALL}>
        <TextAreaField
          label="Extra checks"
          value={d.reviewInstructions}
          onChange={(v) => set('reviewInstructions', v)}
          rows={4}
          placeholder={'Check for SQL injection.\nFlag any new dependency.'}
        />
      </Card>
    </>
  )

  const danger = (
    <Card title="Danger zone" className="border-danger-line">
      <SettingRow label="Delete this project" hint="Removes its cards and checkpoints. The repository is untouched.">
        <Button variant="danger" icon={Trash2} onClick={() => setConfirmDelete(true)}>
          Delete project
        </Button>
      </SettingRow>
    </Card>
  )

  return (
    <>
      <SettingsLayout
        id="project-settings"
        title="Project settings"
        tabs={[
          { id: 'general', label: 'General', dirty: tabDirty('general'), content: general },
          { id: 'agents', label: 'Agents', dirty: tabDirty('agents'), content: agents },
          { id: 'prompts', label: 'Prompts', dirty: tabDirty('prompts'), content: prompts },
          { id: 'danger', label: 'Danger zone', content: danger },
        ]}
        dirty={dirty}
        saving={update.isPending}
        onSave={() => void save().catch(() => {})}
        onRevert={() => setD(initial)}
      />
      {guard.dialog}

      <Dialog
        open={confirmDelete}
        onClose={() => setConfirmDelete(false)}
        title={`Delete ${project.name}?`}
        description="This can't be undone. The repository is untouched."
        footer={
          <>
            <Button variant="ghost" onClick={() => setConfirmDelete(false)}>
              Cancel
            </Button>
            <Button
              variant="danger"
              icon={Trash2}
              loading={remove.isPending}
              onClick={() =>
                remove.mutate(project.id, {
                  onSuccess: () => {
                    // Nothing left to save: no asking on the way out.
                    guard.release()
                    navigate('/')
                  },
                  onError: (e) => toast.error(errorMessage(e)),
                })
              }
            >
              Delete project
            </Button>
          </>
        }
      />
    </>
  )
}

/**
 * Where the repository lives remotely: its `origin`, with a push for the base
 * branch, or, for a local-only repository, publishing it as a new GitHub one.
 */
function RemoteCard({
  project,
  pushAfterMerge,
  onPushAfterMerge,
}: {
  project: Project
  pushAfterMerge: boolean
  onPushAfterMerge: (v: boolean) => void
}) {
  const remote = useProjectRemote(project.id)
  const github = useGithubStatus()
  const push = usePushProject(project.id)
  const publish = usePublishProject(project.id)
  const toast = useToast()
  const folder = project.repoPath.split(/[\\/]/).filter(Boolean).pop() ?? project.name
  const [repoName, setRepoName] = useState(folder)
  const [isPrivate, setIsPrivate] = useState(true)
  const r = remote.data

  return (
    <Card title="Remote">
      {remote.isPending ? (
        <Spinner />
      ) : remote.isError ? (
        <p className="text-xs text-danger">{errorMessage(remote.error)}</p>
      ) : r?.url ? (
        <div className="flex flex-col gap-5">
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="flex items-center gap-2 text-sm text-fg">
                {r.github && <GithubMark size={14} />}
                <span className="truncate font-mono">{r.github ?? r.url}</span>
              </p>
              <p className="mt-0.5 text-[11px] text-fg-faint">
                {r.unpushed === null
                  ? `“${project.baseBranch}” isn't on origin yet.`
                  : r.unpushed === 0
                    ? `“${project.baseBranch}” is up to date with origin.`
                    : `${r.unpushed} commit${r.unpushed === 1 ? '' : 's'} on “${project.baseBranch}” not pushed yet.`}
              </p>
            </div>
            <div className="flex shrink-0 gap-2">
              {r.github && (
                <Button size="sm" variant="ghost" notch="none" icon={ExternalLink} onClick={() => void openUrl(`https://github.com/${r.github}`)}>
                  Open
                </Button>
              )}
              <Button
                size="sm"
                icon={Upload}
                loading={push.isPending}
                disabled={r.unpushed === 0}
                onClick={() =>
                  push.mutate(undefined, {
                    onSuccess: () => toast.success(`Pushed “${project.baseBranch}”.`),
                    onError: (e) => toast.error(`Couldn’t push: ${errorMessage(e)}`),
                  })
                }
              >
                Push
              </Button>
            </div>
          </div>
          <SettingRow label="Push after approving" hint={`Push “${project.baseBranch}” after each merge.`}>
            <Toggle checked={pushAfterMerge} onChange={onPushAfterMerge} label="Push after approving" />
          </SettingRow>
        </div>
      ) : !github.data?.login ? (
        <div className="flex flex-col gap-4">
          <p className="text-xs text-fg-muted">Local only. Sign in to GitHub to publish it.</p>
          <GithubAccount compact />
        </div>
      ) : (
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault()
            publish.mutate(
              { name: repoName, isPrivate },
              {
                onSuccess: (res) => toast.success(`Published to GitHub as ${res.github ?? repoName}.`),
                onError: (err) => toast.error(`Couldn’t publish: ${errorMessage(err)}`),
              },
            )
          }}
        >
          <p className="text-xs text-fg-muted">Local only. Publish it to GitHub:</p>
          <TextField
            label="Repository name"
            value={repoName}
            onChange={setRepoName}
            hint={`Created as ${github.data.login}/${repoName.trim() || '…'}, with “${project.baseBranch}” pushed to it.`}
          />
          <SettingRow label="Private">
            <Toggle checked={isPrivate} onChange={setIsPrivate} label="Private repository" />
          </SettingRow>
          <div>
            <Button type="submit" variant="primary" icon={GithubMark} loading={publish.isPending} disabled={!repoName.trim()}>
              Publish to GitHub
            </Button>
          </div>
        </form>
      )}
    </Card>
  )
}

function BudgetMeter({ spent, budget }: { spent: number; budget: number | null }) {
  if (budget === null) return <p className="text-xs text-fg-muted">Spent so far: <span className="font-mono text-fg">{formatCost(spent)}</span></p>
  const pct = Math.min(100, (spent / budget) * 100)
  const tone = pct >= 100 ? 'bg-danger' : pct >= 75 ? 'bg-warn' : 'bg-accent'
  return (
    <div>
      <p className="flex justify-between text-xs text-fg-secondary">
        <span>
          <span className="font-mono text-fg">{formatCost(spent)}</span> of {formatCost(budget)} spent
        </span>
        <span className="font-mono text-fg-muted">{Math.round(pct)}%</span>
      </p>
      <div role="meter" aria-label="Budget used" aria-valuenow={Math.round(pct)} aria-valuemin={0} aria-valuemax={100} className="mt-1 h-1.5 bg-fill">
        <div className={`h-full ${tone}`} style={{ width: `${pct}%` }} />
      </div>
      {pct >= 100 && <p className="mt-1 text-xs text-danger">Budget reached. Nothing new starts until you raise it.</p>}
    </div>
  )
}
