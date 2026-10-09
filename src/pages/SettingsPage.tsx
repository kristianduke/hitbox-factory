import { useState } from 'react'
import { CheckCircle2, Download, FolderOpen, KeyRound, RefreshCw, Trash2, XCircle } from 'lucide-react'
import { open as openDialog } from '@tauri-apps/plugin-dialog'
import { errorMessage } from '../api/client'
import { useApiKeyStatus, useClaudePath, useClearApiKey, useSetApiKey, useSettings, useUpdateSettings } from '../api/runs'
import type { Settings } from '../bindings'
import { Button } from '../components/ui/Button'
import { Card } from '../components/ui/Card'
import { TextField } from '../components/ui/TextField'
import { SettingRow, Toggle } from '../components/ui/Toggle'
import { useToast } from '../components/ui/Toast'
import { useAppVersion, useDismissedUpdate, useUpdateCheck } from '../api/updates'
import { GithubAccount } from './GithubAccount'
import { Page, PageHeader } from './Page'

/** App-wide settings: where Claude Code is, how many agents run at once, and what closing the window does. */
export function SettingsPage() {
  const settings = useSettings()
  if (!settings.data) return null
  return <Form key={JSON.stringify(settings.data)} initial={settings.data} />
}

function Form({ initial }: { initial: Settings }) {
  const update = useUpdateSettings()
  const located = useClaudePath()
  const toast = useToast()
  const [path, setPath] = useState(initial.claudePath)
  const [concurrent, setConcurrent] = useState(String(initial.maxConcurrent))
  const [closeToTray, setCloseToTray] = useState(initial.closeToTray)
  const dirty =
    path !== initial.claudePath ||
    concurrent !== String(initial.maxConcurrent) ||
    closeToTray !== initial.closeToTray

  return (
    <Page className="max-w-3xl!">
      <PageHeader
        title="Settings"
        actions={
          <Button
            variant="primary"
            disabled={!dirty}
            loading={update.isPending}
            onClick={() =>
              update.mutate(
                { claudePath: path, maxConcurrent: Number(concurrent) || 1, closeToTray },
                { onSuccess: () => toast.success('Settings saved.'), onError: (e) => toast.error(errorMessage(e)) },
              )
            }
          >
            Save changes
          </Button>
        }
      />
      <div className="flex flex-col gap-4">
        <Card title="Claude Code" description="Leave the path empty to find it automatically.">
          <div className="flex flex-col gap-4">
            <TextField
              label="Executable"
              value={path}
              onChange={setPath}
              placeholder="Found automatically"
              labelAccessory={
                <Button
                  size="sm"
                  variant="ghost"
                  notch="none"
                  icon={FolderOpen}
                  onClick={async () => {
                    const file = await openDialog({ title: 'Find claude.exe', filters: [{ name: 'Claude Code', extensions: ['exe', ''] }] })
                    if (typeof file === 'string') setPath(file)
                  }}
                >
                  Browse…
                </Button>
              }
            />
            {located.isPending ? null : located.isError ? (
              <p className="flex items-start gap-2 text-xs text-danger">
                <XCircle size={14} strokeWidth={1.75} className="mt-px shrink-0" aria-hidden="true" />
                {errorMessage(located.error)}
              </p>
            ) : (
              <p className="flex items-center gap-2 text-xs text-fg-muted">
                <CheckCircle2 size={14} strokeWidth={1.75} className="shrink-0 text-accent" aria-hidden="true" />
                Using <code className="font-mono text-fg-secondary">{located.data}</code>
              </p>
            )}
          </div>
        </Card>
        <ApiKeyCard />
        <Card title="GitHub" description="Uses the GitHub CLI's login.">
          <GithubAccount />
        </Card>
        <Card title="Agents" description="Across all projects. Each project also has its own limit.">
          <TextField
            label="Concurrent agents"
            value={concurrent}
            onChange={(v) => setConcurrent(v.replace(/\D/g, '').slice(0, 2))}
            inputMode="numeric"
            hint="1–32"
            className="max-w-48"
          />
        </Card>
        <Card title="Window">
          <SettingRow label="Keep in tray when closed" hint="Agents keep running. Quit from the tray icon.">
            <Toggle checked={closeToTray} onChange={setCloseToTray} label="Keep in tray when closed" />
          </SettingRow>
        </Card>
        <UpdatesCard />
      </div>
    </Page>
  )
}

/** This version, and checking for (and installing) a newer one by hand. */
function UpdatesCard() {
  const version = useAppVersion()
  const check = useUpdateCheck(false)
  // The prompt itself is the UpdateWatcher's; this brings it back.
  const [, setDismissed] = useDismissedUpdate()
  const v = version.data
  return (
    <Card title="Updates">
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0 text-xs">
          <p className="text-fg-secondary">
            Version <span className="font-mono text-fg">{v?.version ?? '…'}</span>
          </p>
          <p className="mt-0.5 text-fg-faint">
            {!v?.updates
              ? 'Development build: no update feed.'
              : check.isFetching
                ? 'Checking…'
                : check.isError
                  ? <span className="text-danger">{errorMessage(check.error)}</span>
                  : check.data
                    ? <span className="text-accent">Version {check.data.version} is available.</span>
                    : check.isFetched
                      ? 'You have the latest version.'
                      : 'Checked at launch and every six hours.'}
          </p>
        </div>
        {v?.updates &&
          (check.data ? (
            <Button size="sm" variant="primary" icon={Download} onClick={() => setDismissed(null)}>
              Install…
            </Button>
          ) : (
            <Button size="sm" icon={RefreshCw} loading={check.isFetching} onClick={() => void check.refetch()}>
              Check now
            </Button>
          ))}
      </div>
    </Card>
  )
}

/**
 * The Anthropic API key, for projects billed to it. Stored in Windows
 * Credential Manager; this screen only ever sees whether one is set and its
 * last four characters.
 */
function ApiKeyCard() {
  const status = useApiKeyStatus()
  const save = useSetApiKey()
  const clear = useClearApiKey()
  const toast = useToast()
  const [key, setKey] = useState('')
  return (
    <Card
      title="API key"
      description="For projects billed to an API key. Stored in Windows Credential Manager."
    >
      <div className="flex flex-col gap-4">
        {status.data?.set ? (
          <div className="flex items-center justify-between gap-3">
            <p className="flex items-center gap-2 text-sm text-fg-secondary">
              <KeyRound size={14} strokeWidth={1.75} aria-hidden="true" className="text-accent" />
              Key set <code className="font-mono text-fg-muted">{status.data.hint}</code>
            </p>
            <Button
              size="sm"
              variant="danger"
              icon={Trash2}
              loading={clear.isPending}
              onClick={() => clear.mutate(undefined, { onSuccess: () => toast.success('API key removed.'), onError: (e) => toast.error(errorMessage(e)) })}
            >
              Remove
            </Button>
          </div>
        ) : (
          <p className="text-xs text-fg-faint">No key set.</p>
        )}
        <form
          className="flex items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault()
            save.mutate(key, {
              onSuccess: () => {
                setKey('')
                toast.success('API key saved.')
              },
              onError: (err) => toast.error(errorMessage(err)),
            })
          }}
        >
          <TextField
            label={status.data?.set ? 'Replace key' : 'Key'}
            type="password"
            value={key}
            onChange={setKey}
            placeholder="sk-ant-…"
            autoComplete="off"
            className="flex-1"
          />
          <Button type="submit" variant="primary" disabled={!key.trim()} loading={save.isPending}>
            Save key
          </Button>
        </form>
      </div>
    </Card>
  )
}
