import { PILL } from './blocks-theme-styles'

export type BlocksPaymentIconsProps = {
  id?: string | undefined
  methods: { label: string }[]
  /** `cards`: small card-shaped tiles; `pills` (default): outlined words. */
  look?: 'pills' | 'cards' | undefined
}

const CARD =
  'grid h-6 w-[2.375rem] place-items-center overflow-hidden rounded-[0.25rem] border border-solid border-black/7 bg-white font-[Arial,sans-serif] text-[0.40625rem] font-bold whitespace-nowrap text-[#222]'

/** The payment methods the store takes, as small outlined pills (UPI, RuPay, Visa …). */
export default function BlocksPaymentIcons({ id, methods, look }: BlocksPaymentIconsProps) {
  // Render logic
  const shown = (methods ?? []).filter((m) => m.label?.trim())
  if (shown.length === 0) return null

  return (
    <ul data-block-id={id} className="m-0 flex list-none flex-wrap items-center gap-2 p-0">
      {shown.map((m, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: methods have no id; the editor orders them by position.
        <li key={i} className={look === 'cards' ? CARD : PILL}>
          {m.label}
        </li>
      ))}
    </ul>
  )
}
