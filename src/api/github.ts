import { useEffect } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { commands, events } from '../bindings'
import { unwrap } from './client'

export const githubKeys = {
  status: ['github', 'status'] as const,
  repos: ['github', 'repos'] as const,
  remote: (projectId: string) => ['projects', projectId, 'remote'] as const,
}

/** Whether `gh` is installed, and who it's signed in as. */
export function useGithubStatus() {
  return useQuery({ queryKey: githubKeys.status, queryFn: () => unwrap(commands.githubStatus()) })
}

/**
 * Start signing in: resolves with the one-time code. `gh` keeps waiting in the
 * background; `onDone` hears how it ended (and the status refetches).
 */
export function useGithubLogin(onDone?: (error: string | null) => void) {
  const qc = useQueryClient()
  useEffect(() => {
    let stop: (() => void) | undefined
    let cancelled = false
    events.githubChanged
      .listen(({ payload }) => {
        qc.invalidateQueries({ queryKey: ['github'] })
        onDone?.(payload.error)
      })
      .then((u) => (cancelled ? u() : (stop = u)))
      .catch(() => {})
    return () => {
      cancelled = true
      stop?.()
    }
  }, [qc, onDone])
  return {
    start: useMutation({ mutationFn: () => unwrap(commands.githubLoginStart()) }),
    cancel: useMutation({ mutationFn: () => unwrap(commands.githubLoginCancel()) }),
  }
}

export function useGithubLogout() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: () => unwrap(commands.githubLogout()),
    onSettled: () => qc.invalidateQueries({ queryKey: ['github'] }),
  })
}

export function useGithubRepos(enabled: boolean) {
  return useQuery({ queryKey: githubKeys.repos, queryFn: () => unwrap(commands.githubRepos()), enabled, staleTime: 60_000 })
}

export function useGithubClone() {
  return useMutation({
    mutationFn: ({ repo, parent }: { repo: string; parent: string }) => unwrap(commands.githubClone(repo, parent)),
  })
}

export function useProjectRemote(projectId: string) {
  return useQuery({ queryKey: githubKeys.remote(projectId), queryFn: () => unwrap(commands.projectRemote(projectId)) })
}

export function usePublishProject(projectId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ name, isPrivate }: { name: string; isPrivate: boolean }) =>
      unwrap(commands.publishProject(projectId, name, isPrivate)),
    onSuccess: (remote) => {
      qc.setQueryData(githubKeys.remote(projectId), remote)
      qc.invalidateQueries({ queryKey: githubKeys.repos })
    },
  })
}

export function usePushProject(projectId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: () => unwrap(commands.pushProject(projectId)),
    onSuccess: (remote) => qc.setQueryData(githubKeys.remote(projectId), remote),
  })
}

/** `owner/name` from a pasted name or URL, as the backend reads it. */
export function parseRepo(input: string): string | null {
  let s = input.trim().replace(/\/+$/, '').replace(/\.git$/, '')
  if (s.startsWith('git@github.com:')) s = s.slice('git@github.com:'.length)
  else if (s.includes('github.com/')) s = s.slice(s.indexOf('github.com/') + 'github.com/'.length)
  else if (s.includes('://') || s.includes('@')) return null
  const [owner, name] = s.split('/')
  const ok = (p?: string) => !!p && /^[A-Za-z0-9._-]+$/.test(p)
  return ok(owner) && ok(name) ? `${owner}/${name}` : null
}
