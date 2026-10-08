import { openUrl } from '@tauri-apps/plugin-opener'
import { errorMessage } from '../api/client'
import { useProfileRunOutput, useStopProfileRun } from '../api/profiles'
import type { ProfileRun } from '../bindings'
import { RunOutput } from '../components/run/RunOutput'
import { useToast } from '../components/ui/Toast'

/** A card's profile run, live: its output from the backend, with Stop and Open wired up. */
export function ProfileRunPanel({ run, onRunAgain }: { run: ProfileRun; onRunAgain?: () => void }) {
  const output = useProfileRunOutput(run.id)
  const stop = useStopProfileRun()
  const toast = useToast()
  return (
    <RunOutput
      run={run}
      lines={output.data ?? []}
      stopping={stop.isPending}
      onStop={() => stop.mutate(run.id, { onError: (e) => toast.error(`Couldn’t stop: ${errorMessage(e)}`) })}
      onOpenUrl={(url) => void openUrl(url)}
      onRunAgain={onRunAgain}
    />
  )
}
