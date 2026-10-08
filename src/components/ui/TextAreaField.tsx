import type { TextareaHTMLAttributes } from 'react'
import { cx } from '../../lib/cx'
import { Field, fieldClass } from './Field'
import type { FieldChrome } from './Field'

export interface TextAreaFieldProps
  extends FieldChrome,
    Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, 'onChange' | 'className'> {
  value: string
  onChange: (value: string) => void
}

/** A labelled multi-line input. Grows with its content (where supported), resizable by hand. */
export function TextAreaField({
  label,
  icon,
  hint,
  error,
  labelAccessory,
  className,
  value,
  onChange,
  rows = 6,
  id,
  ...rest
}: TextAreaFieldProps) {
  return (
    <Field {...{ label, icon, hint, error, labelAccessory, className, id }}>
      {(control) => (
        <textarea
          {...control}
          rows={rows}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          className={cx(
            fieldClass,
            // field-sizing grows the box with its text in Chromium (WebView2);
            // elsewhere `rows` is the height and the handle resizes it.
            'field-sizing-content min-h-24 resize-y leading-relaxed',
            Boolean(error) && 'border-danger-line',
          )}
          {...rest}
        />
      )}
    </Field>
  )
}
