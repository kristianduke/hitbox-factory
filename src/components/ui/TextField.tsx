import { useState } from 'react'
import type { InputHTMLAttributes } from 'react'
import { Eye, EyeOff } from 'lucide-react'
import { cx } from '../../lib/cx'
import { Field, fieldClass } from './Field'
import type { FieldChrome } from './Field'

export { fieldClass }

export interface TextFieldProps
  extends FieldChrome,
    Omit<InputHTMLAttributes<HTMLInputElement>, 'onChange' | 'className'> {
  value: string
  onChange: (value: string) => void
}

/**
 * A labelled text input. `type="password"` gets a show/hide toggle for free.
 */
export function TextField({
  label,
  icon,
  hint,
  error,
  labelAccessory,
  className,
  value,
  onChange,
  type = 'text',
  id,
  ...rest
}: TextFieldProps) {
  const isPassword = type === 'password'
  const [visible, setVisible] = useState(false)

  return (
    <Field {...{ label, icon, hint, error, labelAccessory, className, id }}>
      {(control) => (
        <div className="relative">
          <input
            {...control}
            type={isPassword && visible ? 'text' : type}
            value={value}
            onChange={(e) => onChange(e.target.value)}
            className={cx(fieldClass, isPassword && 'pr-10', Boolean(error) && 'border-danger-line')}
            {...rest}
          />
          {isPassword && (
            <button
              type="button"
              onClick={() => setVisible((v) => !v)}
              aria-label={visible ? 'Hide password' : 'Show password'}
              aria-pressed={visible}
              className="absolute inset-y-0 right-0 flex items-center px-3 text-fg-muted transition hover:text-fg"
            >
              {visible ? (
                <EyeOff className="h-4 w-4" aria-hidden="true" />
              ) : (
                <Eye className="h-4 w-4" aria-hidden="true" />
              )}
            </button>
          )}
        </div>
      )}
    </Field>
  )
}
