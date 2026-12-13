import { PILL } from './blocks-theme-styles'

export type BlocksPaymentIconsProps = {
  id?: string | undefined
  methods: { label: string }[]
}

/** The payment methods the store takes, as small outlined pills (UPI, RuPay, Visa …). */
export default function BlocksPaymentIcons({ id, methods }: BlocksPaymentIconsProps) {
  // Render logic
  const shown = (methods ?? []).filter((m) => m.label?.trim())
  if (shown.length === 0) return null

  return (
    <ul data-block-id={id} className="m-0 flex list-none flex-wrap items-center gap-2 p-0">
      {shown.map((m, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: methods have no id; the editor orders them by position.
        <li key={i} className={PILL}>
          {m.label}
        </li>
      ))}
    </ul>
  )
}
