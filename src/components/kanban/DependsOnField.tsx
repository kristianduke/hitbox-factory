import { Check, X } from 'lucide-react'
import { cx } from '../../lib/cx'
import { Field } from '../ui/Field'
import type { FieldChrome } from '../ui/Field'
import { Select } from '../ui/Select'

export interface DependencyOption {
  id: string
  /** `FGT-3` */
  code: string
  title: string
  /** Its status, in words: "Queued", "Done". */
  status: string
  done: boolean
  /** Picking it would make a loop (it already waits on this card): not offered. */
  loops?: boolean
}

export interface DependsOnFieldProps extends Omit<FieldChrome, 'label'> {
  label?: string
  /** Ids of the cards depended on. */
  value: string[]
  onChange: (ids: string[]) => void
  /** Every card that could be picked or is picked, minus the card itself. */
  options: DependencyOption[]
  id?: string
}

/**
 * The cards a card waits on: each as a row with a remove button, and a
 * dropdown after them to add one. Cards that would make a loop aren't offered.
 */
export function DependsOnField({ label = 'Depends on', value, onChange, options, id, ...chrome }: DependsOnFieldProps) {
  const byId = new Map(options.map((o) => [o.id, o]))
  const picked = value.map((v) => byId.get(v)).filter((o): o is DependencyOption => !!o)
  const addable = options.filter((o) => !value.includes(o.id) && !o.loops)

  return (
    <Field id={id} label={label} {...chrome}>
      {(control) => (
        <div className="flex flex-col gap-1.5">
          {picked.length > 0 && (
            <ul className="flex flex-col border border-line bg-fill">
              {picked.map((o) => (
                <li key={o.id} className="flex items-center gap-2 border-b border-line py-1 pr-1 pl-2 text-xs last:border-b-0">
                  <span className={cx('font-mono text-[11px]', o.done ? 'text-accent' : 'text-fg-muted')}>{o.code}</span>
                  <span className="min-w-0 flex-1 truncate text-fg-secondary" title={o.title}>
                    {o.title}
                  </span>
                  {o.done ? (
                    <Check size={12} strokeWidth={2} className="text-accent" aria-label="Done" />
                  ) : (
                    <span className="text-[10px] text-fg-faint">{o.status}</span>
                  )}
                  <button
                    type="button"
                    onClick={() => onChange(value.filter((v) => v !== o.id))}
                    aria-label={`Remove ${o.code}`}
                    className="flex h-5 w-5 items-center justify-center text-fg-faint transition hover:bg-fill-hover hover:text-fg"
                  >
                    <X size={11} strokeWidth={2} aria-hidden="true" />
                  </button>
                </li>
              ))}
            </ul>
          )}
          <Select
            {...control}
            value=""
            onChange={(v) => v && onChange([...value, v])}
            disabled={addable.length === 0}
            placeholder={addable.length ? 'Add a card…' : 'No cards to add'}
            options={addable.map((o) => ({ value: o.id, label: `${o.code} ${o.title}`, description: o.status }))}
          />
        </div>
      )}
    </Field>
  )
}
