'use client'

import Icon from '../icon'

type CartDrawerSelectProps = {
  label: string
  value: string | undefined
  options: { id: string; title: string; disabled: boolean }[]
  disabled?: boolean | undefined
  onChange: (value: string) => void
  /** Full width of its column (upsell cards); else as wide as its text. */
  block?: boolean | undefined
}

/**
 * A variant picker in the theme's colours: the native select (so phones get their own picker
 * and imported themes' scripts leave it alone) without the browser's look, with a chevron.
 */
export default function CartDrawerSelect({
  label,
  value,
  options,
  disabled,
  onChange,
  block,
}: CartDrawerSelectProps) {
  // Render logic
  return (
    <span className={`relative ${block ? 'flex w-full' : 'inline-flex max-w-full self-start'}`}>
      <select
        aria-label={label}
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
        className="m-0! h-8! w-full min-w-0 cursor-pointer appearance-none truncate rounded-[calc(var(--cu-radius)*0.75)]! border! border-solid! border-(--cu-line)! bg-(--cu-bg)! py-0! pr-7! pl-2.5! text-[0.8125rem]! leading-none! text-(--cu-ink)! shadow-none! transition-[border-color] duration-150 hover:border-(--cu-muted)! focus-visible:outline-2 focus-visible:outline-(--cu-ink) disabled:cursor-default disabled:opacity-60"
      >
        {options.map((o) => (
          <option key={o.id} value={o.id} disabled={o.disabled}>
            {o.title}
          </option>
        ))}
      </select>
      <span className="pointer-events-none absolute top-1/2 right-2 -translate-y-1/2 text-(--cu-muted)">
        <Icon name="chevron-down" size={12} />
      </span>
    </span>
  )
}
