import type { ReactNode } from 'react'

type ChoiceRowProps = {
  /** The radio group's name. */
  name: string
  checked: boolean
  onPick: () => void
  label: string
  hint?: string | undefined
  disabled?: boolean
  /** A picture between the dot and the words. */
  picture?: ReactNode
}

/** One radio choice on the account forms: the dot, the words and a quiet line under them. */
export default function ChoiceRow({
  name,
  checked,
  onPick,
  label,
  hint,
  disabled = false,
  picture,
}: ChoiceRowProps) {
  // Render logic
  return (
    <label
      className={`flex min-h-11 cursor-pointer gap-3 has-disabled:cursor-not-allowed has-disabled:opacity-60 ${picture ? 'items-center' : 'items-start py-1.5'}`}
    >
      <input
        type="radio"
        name={name}
        checked={checked}
        disabled={disabled}
        onChange={onPick}
        className="mt-0! size-5 shrink-0 accent-ck-ink outline-none focus-visible:[box-shadow:0_0_0_3px_var(--ck-ring)]"
      />
      {picture}
      <span className="flex min-w-0 flex-col gap-0.5">
        <span className="text-[0.9375rem] leading-5">{label}</span>
        {hint ? <span className="text-[0.8125rem] text-ck-muted">{hint}</span> : null}
      </span>
    </label>
  )
}
