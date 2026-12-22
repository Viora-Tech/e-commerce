import { Checkbox } from '@commerce/ui/shadcn/checkbox'
import { type ReactNode, useId } from 'react'

type ChoiceRowProps = {
  /** The radio group's name. */
  name: string
  checked: boolean
  /** Called with the new state: always true for a radio, on or off for a tick box. */
  onPick: (checked: boolean) => void
  label: string
  hint?: string | undefined
  disabled?: boolean
  /** A picture between the dot and the words. */
  picture?: ReactNode
  /** Several can be picked: a tick box in place of the dot. */
  multiple?: boolean
}

/** The tick box in the checkout's accent, as on the shop's returns page. */
const TICK =
  'mt-0! size-5 rounded-[0.375rem] border-ck-line-strong! bg-ck-field! after:-inset-3 focus-visible:[box-shadow:0_0_0_3px_var(--ck-ring)] data-checked:border-ck-ink! data-checked:bg-ck-ink! data-checked:text-ck-bg! [&_svg]:size-3.5'

/** One choice on the account forms: the dot or tick, the words and a quiet line under them. */
export default function ChoiceRow({
  name,
  checked,
  onPick,
  label,
  hint,
  disabled = false,
  picture,
  multiple = false,
}: ChoiceRowProps) {
  // Hooks
  const id = useId()

  // Render logic
  return (
    <label
      htmlFor={id}
      className={`flex min-h-11 cursor-pointer gap-3 has-disabled:cursor-not-allowed has-disabled:opacity-60 has-data-disabled:cursor-not-allowed has-data-disabled:opacity-60 ${picture ? 'items-center' : 'items-start py-1.5'}`}
    >
      {multiple ? (
        <Checkbox
          id={id}
          name={name}
          checked={checked}
          disabled={disabled}
          onCheckedChange={(on) => onPick(on === true)}
          className={TICK}
        />
      ) : (
        <input
          id={id}
          type="radio"
          name={name}
          checked={checked}
          disabled={disabled}
          onChange={() => onPick(true)}
          className="mt-0! size-5 shrink-0 accent-ck-ink outline-none focus-visible:[box-shadow:0_0_0_3px_var(--ck-ring)]"
        />
      )}
      {picture}
      <span className="flex min-w-0 flex-col gap-0.5">
        <span className="text-[0.9375rem] leading-5">{label}</span>
        {hint ? <span className="text-[0.8125rem] text-ck-muted">{hint}</span> : null}
      </span>
    </label>
  )
}
