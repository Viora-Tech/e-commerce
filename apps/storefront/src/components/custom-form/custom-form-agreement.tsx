'use client'

import { AGREED, type CustomFormField as Field } from '@commerce/plugin-forms/types'
import { Checkbox } from '@commerce/ui/shadcn/checkbox'
import { CK_LABEL } from '@/lib/checkout-classes'

type CustomFormAgreementProps = {
  field: Field
  /** The words beside the tick box, with `{field_key}` already filled in from the answers. */
  text: string
  agreed: boolean
  error: string | null
  onAgreed: (agreed: boolean) => void
}

/**
 * The shadcn tick box in the checkout's look (as the contract page). The shop's stylesheet is not
 * built from `packages/ui`, so the corners, tick size, touch area and focus ring are set here too.
 */
const TICK =
  'mt-0.5 size-5 shrink-0 rounded-[0.25rem] border-ck-muted! bg-ck-field! after:-inset-3 focus-visible:[box-shadow:0_0_0_3px_var(--ck-ring)] aria-invalid:border-ck-danger! data-checked:border-ck-accent-lift! data-checked:bg-ck-accent! data-checked:text-ck-accent-ink! [&_svg]:size-3.5'

/**
 * An agreement field: a tick box with the merchant's words, which fill in live from the other
 * answers. When the words are in the help line the label is shown above as a heading.
 */
export default function CustomFormAgreement({
  field,
  text,
  agreed,
  error,
  onAgreed,
}: CustomFormAgreementProps) {
  // Render logic
  const id = `cf-${field.key}`

  return (
    <div className="flex flex-col gap-1.5">
      {field.help ? <span className={CK_LABEL}>{field.label}</span> : null}
      <input type="hidden" name={field.key} value={agreed ? AGREED : ''} />
      <div className="flex items-start gap-3 py-1">
        <Checkbox
          id={id}
          checked={agreed}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${id}-error` : undefined}
          onCheckedChange={(v) => onAgreed(v === true)}
          className={TICK}
        />
        <label
          htmlFor={id}
          className="cursor-pointer break-words whitespace-pre-line text-[0.9375rem]"
        >
          {text}
          {field.required ? (
            <span aria-hidden="true" className="text-ck-danger">
              {' *'}
            </span>
          ) : null}
        </label>
      </div>
      {error ? (
        <p id={`${id}-error`} className="text-[0.8125rem] text-ck-danger">
          {error}
        </p>
      ) : null}
    </div>
  )
}
