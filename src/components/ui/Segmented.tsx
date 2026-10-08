import { useRef } from 'react'
import { cx } from '../../lib/cx'

export type SegmentedOption<T extends string> = {
  value: T
  label: string
  icon?: React.ComponentType<{ size?: number; strokeWidth?: number; className?: string }>
}

/**
 * A choice between a few modes, side by side (a radio group): one is always
 * picked. Arrow keys move between options, as radios do.
 */
export function Segmented<T extends string>({
  value,
  onChange,
  options,
  label,
  className,
}: {
  value: T
  onChange: (value: T) => void
  options: SegmentedOption<T>[]
  /** Accessible name for the group. */
  label: string
  className?: string
}) {
  const refs = useRef<(HTMLButtonElement | null)[]>([])
  const index = options.findIndex((o) => o.value === value)

  function onKeyDown(e: React.KeyboardEvent) {
    const step = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0
    if (!step) return
    e.preventDefault()
    const next = (index + step + options.length) % options.length
    onChange(options[next].value)
    refs.current[next]?.focus()
  }

  return (
    <div role="radiogroup" aria-label={label} onKeyDown={onKeyDown} className={cx('flex border border-line bg-canvas/60 p-0.5', className)}>
      {options.map((o, i) => {
        const checked = o.value === value
        const Icon = o.icon
        return (
          <button
            key={o.value}
            ref={(el) => {
              refs.current[i] = el
            }}
            type="button"
            role="radio"
            aria-checked={checked}
            tabIndex={checked ? 0 : -1}
            onClick={() => onChange(o.value)}
            className={cx(
              'flex flex-1 items-center justify-center gap-1.5 px-3 py-1.5 text-xs transition',
              checked ? 'bg-fill-hover text-fg' : 'text-fg-muted hover:bg-fill hover:text-fg',
            )}
          >
            {Icon && <Icon size={13} strokeWidth={1.75} aria-hidden="true" />}
            {o.label}
          </button>
        )
      })}
    </div>
  )
}
