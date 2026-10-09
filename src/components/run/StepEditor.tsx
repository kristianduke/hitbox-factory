import { ArrowDown, ArrowUp, Plus, Trash2 } from 'lucide-react'
import { stepProblems } from '../../api/profiles'
import type { ProfileStep } from '../../bindings'
import { cx } from '../../lib/cx'
import { Button } from '../ui/Button'
import { fieldClass } from '../ui/Field'
import { IconButton } from '../ui/IconButton'
import { Select } from '../ui/Select'
import { TextField } from '../ui/TextField'

/**
 * A step as the editor holds it: a key for the list, and the command kept
 * while the type is Approve, so switching back loses nothing.
 */
export interface StepDraft {
  key: string
  kind: ProfileStep['kind']
  name: string
  command: string
}

let nextKey = 0
const newKey = () => `step-${++nextKey}`

export function stepDraft(s: ProfileStep): StepDraft {
  return { key: newKey(), kind: s.kind, name: s.name, command: s.kind === 'command' ? s.command : '' }
}

export function stepOf(d: StepDraft): ProfileStep {
  return d.kind === 'command' ? { kind: 'command', name: d.name.trim(), command: d.command } : { kind: 'approve', name: d.name.trim() }
}

/** A name no other step has: `step-2`, `step-3`… */
function freshName(steps: StepDraft[]): string {
  for (let n = steps.length + 1; ; n++) {
    const name = `step-${n}`
    if (!steps.some((s) => s.name.trim().toLowerCase() === name)) return name
  }
}

const kinds = [
  { value: 'command', label: 'Command', description: 'Runs a command. Must succeed for the next step to start.' },
  { value: 'approve', label: 'Approve', description: 'Pauses on the step before it, for you to continue or cancel.' },
]

const COMMAND_HINT = "Runs in the card's worktree. $PORT is a free port, different for every run."

/**
 * A run profile's steps: added, removed, reordered and given a type. One
 * command step is just a Command field, as a profile has always been; more
 * become a numbered list. Names must be unique; a clash shows on the step.
 */
export function StepEditor({ steps, onChange }: { steps: StepDraft[]; onChange: (steps: StepDraft[]) => void }) {
  const problems = stepProblems(steps.map(stepOf))
  const set = (i: number, change: Partial<StepDraft>) => onChange(steps.map((s, j) => (j === i ? { ...s, ...change } : s)))
  const move = (i: number, by: number) => {
    const next = [...steps]
    ;[next[i], next[i + by]] = [next[i + by], next[i]]
    onChange(next)
  }
  const add = () => onChange([...steps, { key: newKey(), kind: 'command', name: freshName(steps), command: '' }])
  const addButton = (
    <Button size="sm" variant="ghost" icon={Plus} onClick={add} className="self-start">
      Add step
    </Button>
  )

  const [only] = steps
  if (steps.length === 1 && only.kind === 'command') {
    return (
      <div className="flex flex-col gap-2">
        <TextField
          label="Command"
          value={only.command}
          onChange={(command) => set(0, { command })}
          placeholder="npm run dev -- --port $PORT"
          className="[&_input]:font-mono"
          hint={COMMAND_HINT}
        />
        {addButton}
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-2">
      <p className="text-xs font-medium uppercase tracking-wider text-fg-muted">Steps</p>
      <ol aria-label="Steps" className="flex flex-col border border-line bg-canvas/60">
        {steps.map((s, i) => {
          const n = i + 1
          const problem = problems[i]
          return (
            <li key={s.key} aria-label={`Step ${n}`} className="flex flex-col gap-2 border-b border-line p-3 last:border-b-0">
              <div className="flex items-center gap-2">
                <span className="w-4 shrink-0 font-mono text-xs text-fg-faint">{n}</span>
                <div className="w-32 shrink-0">
                  <Select
                    aria-label={`Step ${n} type`}
                    value={s.kind}
                    onChange={(kind) => set(i, { kind: kind as StepDraft['kind'] })}
                    options={kinds}
                  />
                </div>
                <input
                  aria-label={`Step ${n} name`}
                  aria-invalid={problem.name ? true : undefined}
                  value={s.name}
                  onChange={(e) => set(i, { name: e.target.value })}
                  placeholder="build"
                  spellCheck={false}
                  className={cx(fieldClass, 'min-w-0 flex-1 font-mono', problem.name && 'border-danger-line')}
                />
                <div className="flex shrink-0">
                  <IconButton label={`Move step ${n} up`} icon={ArrowUp} variant="bare" size="sm" disabled={i === 0} onClick={() => move(i, -1)} />
                  <IconButton
                    label={`Move step ${n} down`}
                    icon={ArrowDown}
                    variant="bare"
                    size="sm"
                    disabled={i === steps.length - 1}
                    onClick={() => move(i, 1)}
                  />
                  <IconButton
                    label={`Remove step ${n}`}
                    icon={Trash2}
                    variant="bare"
                    size="sm"
                    disabled={steps.length === 1}
                    onClick={() => onChange(steps.filter((_, j) => j !== i))}
                  />
                </div>
              </div>
              {problem.name && <p className="pl-6 text-xs text-danger">{problem.name}</p>}
              <div className="pl-6">
                {s.kind === 'command' ? (
                  <input
                    aria-label={`Step ${n} command`}
                    value={s.command}
                    onChange={(e) => set(i, { command: e.target.value })}
                    placeholder={i === steps.length - 1 ? 'npm run dev -- --port $PORT' : 'npm run build'}
                    spellCheck={false}
                    className={cx(fieldClass, 'font-mono')}
                  />
                ) : (
                  <p className="text-xs text-fg-muted">
                    {i === 0 ? 'Pauses before anything runs.' : 'Pauses on the output of the step before, to continue or cancel.'}
                  </p>
                )}
              </div>
            </li>
          )
        })}
      </ol>
      <p className="text-[11px] text-fg-faint">
        In order, each once the one before succeeds. Only the last may keep running, like a dev server. {COMMAND_HINT}
      </p>
      {addButton}
    </div>
  )
}
