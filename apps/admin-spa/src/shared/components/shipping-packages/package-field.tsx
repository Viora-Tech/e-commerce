import { Field, FieldDescription, FieldError, FieldLabel } from '@commerce/ui/shadcn/field'
import { Input } from '@commerce/ui/shadcn/input'

type PackageFieldProps = {
  id: string
  label: string
  value: string
  onChange: (text: string) => void
  /** What is wrong with it; undefined while it is right or not checked yet. */
  error?: string | undefined
  hint?: string | undefined
  placeholder?: string | undefined
  /** `numeric` and `decimal` bring up the number pad on a phone. */
  keys?: 'numeric' | 'decimal' | undefined
  maxLength?: number | undefined
  disabled?: boolean | undefined
}

/** One labelled box of the package popup, with its hint or what is wrong under it. */
export default function PackageField({
  id,
  label,
  value,
  onChange,
  error,
  hint,
  placeholder,
  keys,
  maxLength,
  disabled = false,
}: PackageFieldProps) {
  // Render logic
  const note = error ?? hint
  const noteId = `${id}-note`
  return (
    <Field data-invalid={error ? true : undefined} data-disabled={disabled || undefined}>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <Input
        id={id}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        inputMode={keys}
        placeholder={placeholder}
        maxLength={maxLength}
        disabled={disabled}
        autoComplete="off"
        aria-invalid={error ? true : undefined}
        aria-describedby={note ? noteId : undefined}
      />
      {error ? (
        <FieldError id={noteId}>{error}</FieldError>
      ) : hint ? (
        <FieldDescription id={noteId}>{hint}</FieldDescription>
      ) : null}
    </Field>
  )
}
