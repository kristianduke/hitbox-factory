import { useCallback, useState } from 'react'
import { Copy, ExternalLink, LogOut } from 'lucide-react'
import { openUrl } from '@tauri-apps/plugin-opener'
import { errorMessage } from '../api/client'
import { useGithubLogin, useGithubLogout, useGithubStatus } from '../api/github'
import type { GithubLogin } from '../bindings'
import { GithubMark } from '../components/brand/GithubMark'
import { Button } from '../components/ui/Button'
import { Spinner } from '../components/ui/Loading'
import { useToast } from '../components/ui/Toast'

/**
 * The GitHub account, through the GitHub CLI's own login: who it is, or a
 * device-code sign-in. `compact` drops the signed-in row's sign-out button
 * (for places that only need to know you're signed in).
 */
export function GithubAccount({ compact = false }: { compact?: boolean }) {
  const status = useGithubStatus()
  const logout = useGithubLogout()
  const toast = useToast()

  if (status.isPending) return <Spinner />
  if (status.isError) return <p className="text-xs text-danger">{errorMessage(status.error)}</p>
  if (!status.data.installed) {
    return (
      <div className="flex flex-col items-start gap-3">
        <p className="text-sm text-fg-secondary">
          The GitHub CLI isn’t installed.
        </p>
        <Button size="sm" icon={ExternalLink} onClick={() => void openUrl('https://cli.github.com/')}>
          Get the GitHub CLI
        </Button>
      </div>
    )
  }
  if (!status.data.login) return <SignIn />
  return (
    <div className="flex items-center justify-between gap-3">
      <p className="flex items-center gap-2 text-sm text-fg-secondary">
        <GithubMark size={14} className="text-fg" />
        Signed in as <span className="font-mono text-fg">{status.data.login}</span>
      </p>
      {!compact && (
        <Button
          size="sm"
          variant="ghost"
          icon={LogOut}
          loading={logout.isPending}
          onClick={() => logout.mutate(undefined, { onError: (e) => toast.error(errorMessage(e)) })}
        >
          Sign out
        </Button>
      )}
    </div>
  )
}

/** Device-flow sign-in: show the code, open github.com/login/device, wait. */
function SignIn() {
  const toast = useToast()
  const [pending, setPending] = useState<GithubLogin | null>(null)
  const onDone = useCallback(
    (error: string | null) => {
      setPending(null)
      if (error) toast.error(`GitHub sign-in failed: ${error}`)
      else toast.success('Signed in to GitHub.')
    },
    [toast],
  )
  const login = useGithubLogin(onDone)

  if (!pending) {
    return (
      <div className="flex flex-col items-start gap-3">
                <Button
          variant="primary"
          icon={GithubMark}
          loading={login.start.isPending}
          onClick={() =>
            login.start.mutate(undefined, {
              onSuccess: (code) => {
                setPending(code)
                void navigator.clipboard?.writeText(code.code).catch(() => {})
                void openUrl(code.url).catch(() => {})
              },
              onError: (e) => toast.error(errorMessage(e)),
            })
          }
        >
          Sign in with GitHub
        </Button>
      </div>
    )
  }
  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm text-fg-secondary">
        Enter this code on GitHub (copied to your clipboard):
      </p>
      <div className="flex items-center gap-2">
        <code aria-label="One-time code" className="border border-line bg-canvas/60 px-3 py-1.5 font-mono text-lg tracking-widest text-fg">
          {pending.code}
        </code>
        <Button size="sm" variant="ghost" icon={Copy} notch="none" onClick={() => void navigator.clipboard?.writeText(pending.code)}>
          Copy
        </Button>
        <Button size="sm" variant="ghost" icon={ExternalLink} notch="none" onClick={() => void openUrl(pending.url)}>
          Open GitHub
        </Button>
      </div>
      <div className="flex items-center gap-3 text-xs text-fg-muted">
        <Spinner />
        Waiting for GitHub…
        <Button
          size="sm"
          variant="ghost"
          notch="none"
          onClick={() => {
            login.cancel.mutate()
            setPending(null)
          }}
        >
          Cancel
        </Button>
      </div>
    </div>
  )
}
