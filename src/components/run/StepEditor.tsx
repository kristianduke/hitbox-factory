import { ArrowDown, ArrowUp, Plus, Trash2 } from 'lucide-react'
import { STEP_MODELS, stepProblems } from '../../api/profiles'
import type { ProfileStep } from '../../bindings'
import { cx } from '../../lib/cx'
import { Button } from '../ui/Button'
import { fieldClass } from '../ui/Field'
import { IconButton } from '../ui/IconButton'
import { Segmented } from '../ui/Segmented'
import { Select } from '../ui/Select'
import { TextField } from '../ui/TextField'
import { Toggle } from '../ui/Toggle'

/**
 * A step as the editor holds it: a key for the list, and every type's
 * settings kept while it's another type, so switching back loses nothing.
 * The budget is as typed.
 */
export interface StepDraft {
  key: string
  kind: ProfileStep['kind']
  name: string
  command: string
  prompt: string
  model: string
  budget: string
  allowEdits: boolean
  /** A choice step's, as typed: blanks are dropped on save. */
  options: string[]
}

let nextKey = 0
const newKey = () => `step-${++nextKey}`

const blank = { command: '', prompt: '', model: 'sonnet', budget: '', allowEdits: false, options: ['', ''] }

export function stepDraft(s: ProfileStep): StepDraft {
  const d: StepDraft = { ...blank, key: newKey(), kind: s.kind, name: s.name }
  if (s.kind === 'command') d.command = s.command
  if (s.kind === 'choice') d.options = [...s.options]
  if (s.kind === 'claude') {
    Object.assign(d, { prompt: s.prompt, model: s.model, budget: s.budgetUsd === null ? '' : String(s.budgetUsd), allowEdits: s.allowEdits })
  }
  return d
}

export function stepOf(d: StepDraft): ProfileStep {
  const name = d.name.trim()
  switch (d.kind) {
    case 'command':
      return { kind: 'command', name, command: d.command }
    case 'approve':
      return { kind: 'approve', name }
    case 'choice':
      return { kind: 'choice', name, options: d.options.map((o) => o.trim()).filter(Boolean) }
    case 'claude':
      return {
        kind: 'claude',
        name,
        prompt: d.prompt,
        model: d.model,
        budgetUsd: d.budget.trim() ? Number(d.budget.trim().replace(/^\$/, '')) : null,
        allowEdits: d.allowEdits,
      }
  }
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
  { value: 'claude', label: 'Claude', description: 'Asks Claude Code. Its answer is the step’s result.' },
  { value: 'approve', label: 'Approve', description: 'Pauses on the step before it, for you to check, edit and continue.' },
  { value: 'choice', label: 'Choice', description: 'Pauses for you to pick an option. The pick is the step’s result.' },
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
  const add = () => onChange([...steps, { ...blank, key: newKey(), kind: 'command', name: freshName(steps) }])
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
                <div className="w-36 shrink-0">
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
                ) : s.kind === 'claude' ? (
                  <ClaudeStep n={n} step={s} problem={problem} onChange={(change) => set(i, change)} />
                ) : s.kind === 'choice' ? (
                  <ChoiceStep n={n} step={s} problem={problem} onChange={(change) => set(i, change)} />
                ) : (
                  <p className="text-xs text-fg-muted">
                    {i === 0
                      ? 'Pauses before anything runs.'
                      : 'Pauses on the output of the step before, to edit its result and continue, or cancel.'}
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
      <p className="text-[11px] text-fg-faint">
        <code className="font-mono text-fg-muted">{'{{name}}'}</code> in a command, variable or prompt is an earlier
        step’s result; <code className="font-mono text-fg-muted">{'{{name.file}}'}</code> is a file holding it, safer in
        commands.
      </p>
      {addButton}
    </div>
  )
}

/** A Claude step's settings: the prompt, the model, a budget and whether it may edit files. */
function ClaudeStep({
  n,
  step,
  problem,
  onChange,
}: {
  n: number
  step: StepDraft
  problem: { budget?: string }
  onChange: (change: Partial<StepDraft>) => void
}) {
  return (
    <div className="flex flex-col gap-2">
      <textarea
        aria-label={`Step ${n} prompt`}
        value={step.prompt}
        onChange={(e) => onChange({ prompt: e.target.value })}
        rows={3}
        placeholder="Write release notes from git log since the last release."
        className={cx(fieldClass, 'field-sizing-content min-h-20 resize-y leading-relaxed')}
      />
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <Segmented label={`Step ${n} model`} value={step.model} onChange={(model) => onChange({ model })} options={STEP_MODELS} />
        <label className="flex items-center gap-1.5 text-xs text-fg-muted">
          Budget $
          <input
            aria-label={`Step ${n} budget`}
            aria-invalid={problem.budget ? true : undefined}
            value={step.budget}
            onChange={(e) => onChange({ budget: e.target.value })}
            inputMode="decimal"
            placeholder="No limit"
            className={cx(fieldClass, 'w-24 px-2 py-1.5 font-mono', problem.budget && 'border-danger-line')}
          />
        </label>
        <div className="flex items-center gap-2 text-xs text-fg-muted">
          <Toggle label={`Step ${n} may edit files`} checked={step.allowEdits} onChange={(allowEdits) => onChange({ allowEdits })} />
          Edit files
        </div>
      </div>
      {problem.budget && <p className="text-xs text-danger">{problem.budget}</p>}
      <p className="text-[11px] text-fg-faint">
        {step.allowEdits ? 'May edit files in the run’s folder.' : 'Reads the code and git history only.'} No other commands.
        The project’s budget still applies.
      </p>
    </div>
  )
}

/** A choice step's options: typed, added, removed and reordered. */
function ChoiceStep({
  n,
  step,
  problem,
  onChange,
}: {
  n: number
  step: StepDraft
  problem: { options?: string }
  onChange: (change: Partial<StepDraft>) => void
}) {
  const options = step.options
  const set = (j: number, value: string) => onChange({ options: options.map((o, k) => (k === j ? value : o)) })
  const move = (j: number, by: number) => {
    const next = [...options]
    ;[next[j], next[j + by]] = [next[j + by], next[j]]
    onChange({ options: next })
  }
  const name = step.name.trim() || 'name'
  return (
    <div className="flex flex-col gap-2">
      <ul aria-label={`Step ${n} options`} className="flex flex-col gap-1.5">
        {options.map((o, j) => (
          <li key={j} className="flex items-center gap-2">
            <input
              aria-label={`Step ${n} option ${j + 1}`}
              value={o}
              onChange={(e) => set(j, e.target.value)}
              placeholder={['patch', 'minor', 'major'][j] ?? 'option'}
              spellCheck={false}
              className={cx(fieldClass, 'min-w-0 flex-1 font-mono', problem.options && 'border-danger-line')}
            />
            <div className="flex shrink-0">
              <IconButton label={`Move option ${j + 1} up`} icon={ArrowUp} variant="bare" size="sm" disabled={j === 0} onClick={() => move(j, -1)} />
              <IconButton
                label={`Move option ${j + 1} down`}
                icon={ArrowDown}
                variant="bare"
                size="sm"
                disabled={j === options.length - 1}
                onClick={() => move(j, 1)}
              />
              <IconButton
                label={`Remove option ${j + 1}`}
                icon={Trash2}
                variant="bare"
                size="sm"
                disabled={options.length === 1}
                onClick={() => onChange({ options: options.filter((_, k) => k !== j) })}
              />
            </div>
          </li>
        ))}
      </ul>
      {problem.options && <p className="text-xs text-danger">{problem.options}</p>}
      <Button size="sm" variant="ghost" icon={Plus} onClick={() => onChange({ options: [...options, ''] })} className="self-start">
        Add option
      </Button>
      <p className="text-[11px] text-fg-faint">
        Pauses for you to pick one. Later steps get it as <code className="font-mono text-fg-muted">{`{{${name}}}`}</code>.
      </p>
    </div>
  )
}
