'use client'

import { parseSerialList, serialKey } from '@commerce/core/serials'
import { Field, FieldDescription, FieldLabel } from '@commerce/ui/shadcn/field'
import { Textarea } from '@commerce/ui/shadcn/textarea'
import { serialAddContent } from '@/data/serials'
import { useCopy } from '@/hooks/use-copy'

type SerialListFieldProps = {
  id: string
  label: string
  value: string
  onChange: (value: string) => void
  /** Why it cannot be saved as it is ("5 serials for 4 accepted units"). */
  error?: string | null
  autoFocus?: boolean
  disabled?: boolean
}

/** The serials typed, scanned or pasted, each once. */
export function serialsIn(text: string): { serials: string[]; twice: number } {
  const all = parseSerialList(text)
  const byKey = new Map<string, string>()
  for (const s of all) if (!byKey.has(serialKey(s))) byKey.set(serialKey(s), s)
  return { serials: [...byKey.values()], twice: all.length - byKey.size }
}

/**
 * The box serials are scanned or pasted into, one per line: a USB scanner types the code and
 * presses Enter, which starts the next line. Says how many there are, and how many twice.
 */
export default function SerialListField({
  id,
  label,
  value,
  onChange,
  error,
  autoFocus,
  disabled,
}: SerialListFieldProps) {
  // Hooks
  const copy = useCopy(serialAddContent)

  // Render logic
  const { serials, twice } = serialsIn(value)

  return (
    <Field data-invalid={error ? true : undefined}>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <Textarea
        id={id}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={copy.listPlaceholder}
        rows={7}
        autoFocus={autoFocus}
        disabled={disabled}
        autoComplete="off"
        autoCorrect="off"
        autoCapitalize="off"
        spellCheck={false}
        aria-invalid={error ? true : undefined}
        aria-describedby={`${id}-note`}
        className="max-h-72 font-mono wrap-anywhere"
      />
      <FieldDescription id={`${id}-note`} aria-live="polite" className="tabular-nums">
        {error ? (
          <span className="text-danger">{error}</span>
        ) : (
          <>
            {copy.count(serials.length)}
            {twice > 0 ? ` · ${copy.twice(twice)}` : null}
          </>
        )}
      </FieldDescription>
    </Field>
  )
}
