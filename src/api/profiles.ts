import { useEffect, useReducer } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { QueryClient } from '@tanstack/react-query'
import { commands, events } from '../bindings'
import type { OutputLine, ProfileRun, ProfileStep, RunProfile, RunProfileInput, RunProfilesFile } from '../bindings'
import { unwrap } from './client'

export const profileKeys = {
  list: (projectId: string) => ['projects', projectId, 'run-profiles'] as const,
  /** The repository file, `.hitbox/run-profiles.json`, and how it stands. */
  file: (projectId: string) => ['projects', projectId, 'run-profiles-file'] as const,
  runs: (cardId: string) => ['card', cardId, 'profile-runs'] as const,
  /** Runs in the project's own folder, from the project bar. */
  projectRuns: (projectId: string) => ['projects', projectId, 'profile-runs'] as const,
  output: (runId: string) => ['profile-run', runId, 'output'] as const,
  setups: (cardId: string) => ['card', cardId, 'profile-setups'] as const,
}

// ---------------------------------------------------------------- profiles

export function useRunProfiles(projectId: string) {
  return useQuery({ queryKey: profileKeys.list(projectId), queryFn: () => unwrap(commands.listRunProfiles(projectId)) })
}

/** The profiles and their repository file, both read again (the file may have changed by hand). */
function refreshProfiles(qc: QueryClient, projectId: string) {
  return Promise.all([
    qc.invalidateQueries({ queryKey: profileKeys.list(projectId) }),
    qc.invalidateQueries({ queryKey: profileKeys.file(projectId) }),
  ])
}

/** Create (no `id`) or replace a profile. Kept in the repository, the file is written too. */
export function useSaveRunProfile(projectId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ id, input }: { id?: string; input: RunProfileInput }) =>
      unwrap(id ? commands.updateRunProfile(id, input) : commands.createRunProfile(projectId, input)),
    // A refused edit may still have loaded the file first.
    onSettled: () => refreshProfiles(qc, projectId),
  })
}

export function useDeleteRunProfile(projectId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => unwrap(commands.deleteRunProfile(id)),
    onSettled: () => refreshProfiles(qc, projectId),
  })
}

// ------------------------------------------------------ the repository file

/**
 * The project's run profiles file in its repository and how it stands. Kept
 * there, reading it also loads it into the app's profiles.
 */
export function useRunProfilesFile(projectId: string) {
  return useQuery({ queryKey: profileKeys.file(projectId), queryFn: () => unwrap(commands.runProfilesFile(projectId)) })
}

/** Read the file again, as after editing it by hand. */
export function useReloadRunProfiles(projectId: string) {
  const qc = useQueryClient()
  return useMutation({ mutationFn: () => refreshProfiles(qc, projectId) })
}

function useFileAction(projectId: string, action: (projectId: string) => Promise<RunProfilesFile>) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: () => action(projectId),
    onSuccess: (file) => {
      qc.setQueryData(profileKeys.file(projectId), file)
      return qc.invalidateQueries({ queryKey: profileKeys.list(projectId) })
    },
  })
}

/** Write the profiles to the file and keep them there. Nothing is committed. */
export function useSaveRunProfilesFile(projectId: string) {
  return useFileAction(projectId, (id) => unwrap(commands.saveRunProfilesFile(id)))
}

/** Replace the profiles with the file's and keep them there. */
export function useLoadRunProfilesFile(projectId: string) {
  return useFileAction(projectId, (id) => unwrap(commands.loadRunProfilesFile(id)))
}

/** Stop keeping the profiles in the repository. The file stays. */
export function useUnlinkRunProfilesFile(projectId: string) {
  return useFileAction(projectId, (id) => unwrap(commands.unlinkRunProfilesFile(id)))
}

/**
 * The Profile Maker: an agent reads the repository and drafts a profile
 * (`hint` may be empty). Nothing is saved; the draft opens in the editor.
 */
export function useDraftRunProfile(projectId: string) {
  return useMutation({
    mutationFn: ({ hint, requestId }: { hint: string; requestId: string }) =>
      unwrap(commands.draftRunProfile(projectId, hint, requestId)),
  })
}

export function useCancelProfileDraft() {
  return useMutation({ mutationFn: (requestId: string) => unwrap(commands.cancelProfileDraft(requestId)) })
}

const activeProfileKey = (projectId: string) => `hitbox-factory.active-run-profile.${projectId}`

/**
 * The profile the project bar runs: the one picked last in this project (kept
 * on this machine, across restarts), or the first if that's gone.
 */
export function useActiveRunProfile(projectId: string, profiles: RunProfile[] | undefined) {
  const [, changed] = useReducer((n: number) => n + 1, 0)
  let stored: string | null = null
  try {
    stored = localStorage.getItem(activeProfileKey(projectId))
  } catch {
    // a convenience; the first profile will do
  }
  const active = profiles?.find((p) => p.id === stored) ?? profiles?.[0]
  function pick(profileId: string) {
    try {
      localStorage.setItem(activeProfileKey(projectId), profileId)
    } catch {
      // a convenience; fine without it
    }
    changed()
  }
  return [active, pick] as const
}

// -------------------------------------------------------------------- runs

/** A card's profile runs this session, newest first. Kept current by `useProfileEvents`. */
export function useProfileRuns(cardId: string | undefined) {
  return useQuery({
    queryKey: profileKeys.runs(cardId ?? ''),
    queryFn: () => unwrap(commands.listProfileRuns(cardId!)),
    enabled: !!cardId,
  })
}

/** Runs in the project's own folder this session, newest first. Kept current by `useProfileEvents`. */
export function useProjectProfileRuns(projectId: string) {
  return useQuery({
    queryKey: profileKeys.projectRuns(projectId),
    queryFn: () => unwrap(commands.listProjectProfileRuns(projectId)),
  })
}

/** A run's output: loaded once, then extended live by `useProfileEvents`. */
export function useProfileRunOutput(runId: string | undefined) {
  return useQuery({
    queryKey: profileKeys.output(runId ?? ''),
    queryFn: () => unwrap(commands.profileRunOutput(runId!)),
    enabled: !!runId,
    staleTime: Infinity,
  })
}

/** The profiles whose setup has run in the card's worktree. */
export function useCardProfileSetups(cardId: string | undefined) {
  return useQuery({
    queryKey: profileKeys.setups(cardId ?? ''),
    queryFn: () => unwrap(commands.cardProfileSetups(cardId!)),
    enabled: !!cardId,
  })
}

export function useStartProfileRun() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ cardId, profileId, rerunSetup }: { cardId: string; profileId: string; rerunSetup: boolean }) =>
      unwrap(commands.startProfileRun(cardId, profileId, rerunSetup)),
    onSuccess: (run) => upsertRun(qc, run),
  })
}

/** Run a profile in the project's own folder (its main checkout). */
export function useStartProjectProfileRun(projectId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ profileId, rerunSetup = false }: { profileId: string; rerunSetup?: boolean }) =>
      unwrap(commands.startProjectProfileRun(projectId, profileId, rerunSetup)),
    onSuccess: (run) => upsertRun(qc, run),
  })
}

export function useStopProfileRun() {
  return useMutation({ mutationFn: (runId: string) => unwrap(commands.stopProfileRun(runId)) })
}

/**
 * Answer a run waiting at an approve step: Continue (`proceed`) or Cancel.
 * `edited` replaces the previous step's result for the steps after.
 */
export function useAnswerProfileStep() {
  return useMutation({
    mutationFn: ({ runId, proceed, edited }: { runId: string; proceed: boolean; edited?: string }) =>
      unwrap(commands.answerProfileStep(runId, proceed, edited ?? null)),
  })
}

/** Answer a run waiting at a choice step with one of its options. Cancel is `useAnswerProfileStep`. */
export function useChooseProfileStep() {
  return useMutation({
    mutationFn: ({ runId, option }: { runId: string; option: string }) => unwrap(commands.chooseProfileStep(runId, option)),
  })
}

/**
 * Put a run in its card's list, or its project's for the main folder. A new
 * run of a profile replaces that profile's ended one, as the backend does.
 */
function upsertRun(qc: QueryClient, run: ProfileRun) {
  const key = run.cardId ? profileKeys.runs(run.cardId) : profileKeys.projectRuns(run.projectId)
  qc.setQueryData<ProfileRun[]>(key, (list) => {
    if (!list) return [run]
    if (list.some((r) => r.id === run.id)) return list.map((r) => (r.id === run.id ? run : r))
    return [run, ...list.filter((r) => !(r.profileId === run.profileId && r.endedAt !== null))]
  })
}

/**
 * Profile runs' output and state changes, into the query cache. Mount once,
 * high in the tree, beside `useBackendEvents`. Lines are keyed by sequence
 * number, so a fetch racing an event can't double one up.
 */
export function useProfileEvents() {
  const qc = useQueryClient()
  useEffect(() => {
    const stops: (() => void)[] = []
    let cancelled = false
    const subscribe = async () => {
      try {
        const unlisten = await Promise.all([
          events.profileOutput.listen(({ payload }) => {
            qc.setQueryData<OutputLine[]>(profileKeys.output(payload.runId), (list) => {
              if (!list) return list // not loaded: it'll fetch everything when shown
              if (list.some((l) => l.seq === payload.line.seq)) return list
              const last = list[list.length - 1]
              // The backend keeps the last 5000 lines; so does the panel.
              const next = [...list, payload.line].slice(-5000)
              return last && last.seq > payload.line.seq ? next.sort((a, b) => a.seq - b.seq) : next
            })
          }),
          events.profileRunChanged.listen(({ payload }) => {
            upsertRun(qc, payload)
            // Setup is recorded as a run moves past it.
            if (payload.cardId) qc.invalidateQueries({ queryKey: profileKeys.setups(payload.cardId) })
          }),
        ])
        if (cancelled) unlisten.forEach((u) => u())
        else stops.push(...unlisten)
      } catch {
        // Outside Tauri (a plain browser) there are no events to hear.
      }
    }
    void subscribe()
    return () => {
      cancelled = true
      stops.forEach((s) => s())
    }
  }, [qc])
}

// ------------------------------------------------------------- the editor

/** What a profile runs, in a line: its command, or its steps by name. */
export function profileSummary(p: { steps: ProfileStep[] }): string {
  const [first] = p.steps
  if (p.steps.length === 1 && first.kind === 'command') return first.command
  return p.steps.map((s) => s.name).join(' › ')
}

/** A step name: a short identifier (`build`, `run-tests`), as the backend checks it. */
export const STEP_NAME = /^[A-Za-z][A-Za-z0-9_-]{0,31}$/

export interface StepProblem {
  name?: string
  command?: string
  prompt?: string
  budget?: string
  options?: string
}

/** What's wrong with each step, if anything; the backend checks the same. */
export function stepProblems(steps: ProfileStep[]): StepProblem[] {
  return steps.map((s, i) => {
    const name = s.name.trim()
    return {
      name: !name
        ? 'Needs a name.'
        : !STEP_NAME.test(name)
          ? 'Letters, digits, - and _, starting with a letter.'
          : steps.some((o, j) => j < i && o.name.trim().toLowerCase() === name.toLowerCase())
            ? 'Another step has this name.'
            : undefined,
      command: s.kind === 'command' && !s.command.trim() ? 'Needs a command.' : undefined,
      prompt: s.kind === 'claude' && !s.prompt.trim() ? 'Needs a prompt.' : undefined,
      budget: s.kind === 'claude' && s.budgetUsd !== null && !(s.budgetUsd > 0) ? 'Dollars, more than 0.' : undefined,
      options: s.kind === 'choice' ? optionProblem(s.options) : undefined,
    }
  })
}

/** A choice step's options: two or more, none twice (blanks don't count). */
function optionProblem(options: string[]): string | undefined {
  const given = options.map((o) => o.trim()).filter(Boolean)
  if (given.length < 2) return 'Needs at least two options.'
  const twice = given.find((o, i) => given.indexOf(o) !== i)
  return twice === undefined ? undefined : `“${twice}” is there twice.`
}

/** No problems at all. */
export const stepOk = (p: StepProblem) => !p.name && !p.command && !p.prompt && !p.budget && !p.options

/** The models a Claude step may run on. */
export const STEP_MODELS = [
  { value: 'sonnet', label: 'Sonnet' },
  { value: 'opus', label: 'Opus' },
]

/** `KEY=value` lines, as the profile editor shows environment variables. */
export function envToText(env: { key: string; value: string }[]): string {
  return env.map((v) => `${v.key}=${v.value}`).join('\n')
}

export function envFromText(text: string): { key: string; value: string }[] {
  return text
    .split(/\r?\n/)
    .filter((line) => line.trim())
    .map((line) => {
      const at = line.indexOf('=')
      return at < 0 ? { key: line.trim(), value: '' } : { key: line.slice(0, at).trim(), value: line.slice(at + 1) }
    })
}

/** One path per line. */
export function linesFromText(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
}
