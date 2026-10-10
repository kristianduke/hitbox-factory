import { openUrl } from '@tauri-apps/plugin-opener'
import { errorMessage } from '../api/client'
import { useAnswerProfileStep, useChooseProfileStep, useProfileRunOutput, useStopProfileRun } from '../api/profiles'
import type { ProfileRun } from '../bindings'
import { RunOutput } from '../components/run/RunOutput'
import { useToast } from '../components/ui/Toast'

/** A card's profile run, live: its output from the backend, with Stop, Open, approvals and choices wired up. */
export function ProfileRunPanel({ run, onRunAgain }: { run: ProfileRun; onRunAgain?: () => void }) {
  const output = useProfileRunOutput(run.id)
  const stop = useStopProfileRun()
  const answer = useAnswerProfileStep()
  const choose = useChooseProfileStep()
  const toast = useToast()
  return (
    <RunOutput
      run={run}
      lines={output.data ?? []}
      stopping={stop.isPending}
      onStop={() => stop.mutate(run.id, { onError: (e) => toast.error(`Couldn’t stop: ${errorMessage(e)}`) })}
      onOpenUrl={(url) => void openUrl(url)}
      onRunAgain={onRunAgain}
      answering={answer.isPending || choose.isPending}
      onAnswer={(proceed, edited) =>
        answer.mutate(
          { runId: run.id, proceed, edited },
          { onError: (e) => toast.error(`Couldn’t ${proceed ? 'continue' : 'cancel'}: ${errorMessage(e)}`) },
        )
      }
      onChoose={(option) =>
        choose.mutate({ runId: run.id, option }, { onError: (e) => toast.error(`Couldn’t pick ${option}: ${errorMessage(e)}`) })
      }
    />
  )
}
