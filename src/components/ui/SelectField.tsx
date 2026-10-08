import { Field } from './Field'
import type { FieldChrome } from './Field'
import { Select } from './Select'
import type { SelectProps } from './Select'

export type { SelectOption } from './Select'

export interface SelectFieldProps
  extends FieldChrome,
    Omit<SelectProps, 'id' | 'className' | 'aria-invalid' | 'aria-describedby' | 'aria-label'> {
  id?: string
}

/** A labelled `Select`, the house dropdown in the shared field frame. */
export function SelectField({
  label,
  icon,
  hint,
  error,
  labelAccessory,
  className,
  id,
  ...select
}: SelectFieldProps) {
  return (
    <Field {...{ label, icon, hint, error, labelAccessory, className, id }}>
      {(control) => <Select {...select} {...control} />}
    </Field>
  )
}
