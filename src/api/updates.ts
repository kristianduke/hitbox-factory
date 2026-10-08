import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { commands } from '../bindings'
import { unwrap } from './client'

export const updateKeys = {
  version: ['app', 'version'] as const,
  check: ['app', 'update'] as const,
  dismissed: ['app', 'update', 'dismissed'] as const,
}

/** This build's version, and whether it has an update feed. */
export function useAppVersion() {
  return useQuery({ queryKey: updateKeys.version, queryFn: () => unwrap(commands.appVersion()), staleTime: Infinity })
}

/** Download and install the newer version; the app restarts when it's done. */
export function useInstallUpdate() {
  return useMutation({ mutationFn: () => unwrap(commands.updateInstall()) })
}

/** The feed's newer version, if any; `every` (ms) re-checks in the background. */
export function useUpdateCheck(enabled: boolean, every: number | false = false) {
  return useQuery({
    queryKey: updateKeys.check,
    queryFn: () => unwrap(commands.updateCheck()),
    enabled,
    staleTime: Infinity,
    refetchInterval: every,
    refetchIntervalInBackground: true,
  })
}

/**
 * The version "Later" was said to this session (the prompt stays away until
 * next launch), and a setter; null brings the prompt back.
 */
export function useDismissedUpdate() {
  const qc = useQueryClient()
  const { data } = useQuery({
    queryKey: updateKeys.dismissed,
    queryFn: () => null as string | null,
    staleTime: Infinity,
    gcTime: Infinity,
  })
  return [data ?? null, (version: string | null) => qc.setQueryData(updateKeys.dismissed, version)] as const
}
