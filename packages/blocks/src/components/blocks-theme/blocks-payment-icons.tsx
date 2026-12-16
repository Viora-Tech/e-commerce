import { PAYMENT_MARKS } from '../../data/payment-marks'
import { PILL } from './blocks-theme-styles'

export type BlocksPaymentIconsProps = {
  id?: string | undefined
  methods: { label: string }[]
  /**
   * `cards`: small card-shaped tiles; `marks`: larger ones with each method's logo (a name we
   * have no logo for stays words); `pills` (default): outlined words.
   */
  look?: 'pills' | 'cards' | 'marks' | undefined
}

const CARD =
  'grid h-6 w-[2.375rem] place-items-center overflow-hidden rounded-[0.25rem] border border-solid border-black/7 bg-white font-[Arial,sans-serif] text-[0.40625rem] font-bold whitespace-nowrap text-[#222]'

/** White in both modes, so every logo keeps its own colours. */
const TILE =
  'flex h-[1.875rem] w-12 items-center justify-center overflow-hidden rounded-[0.375rem] bg-white px-[0.36rem] py-[0.3rem] font-[Arial,sans-serif] text-[0.5rem] font-bold whitespace-nowrap text-[#222] shadow-[inset_0_0_0_0.0625rem_rgb(0_0_0/0.08)] motion-safe:transition-[translate] motion-safe:hover:-translate-y-0.5'
const LOOK = { pills: PILL, cards: CARD, marks: TILE }

/** The payment methods the store takes, as small outlined pills (UPI, RuPay, Visa …). */
export default function BlocksPaymentIcons({ id, methods, look }: BlocksPaymentIconsProps) {
  // Render logic
  const shown = (methods ?? []).filter((m) => m.label?.trim())
  if (shown.length === 0) return null

  const markOf = (label: string) =>
    look === 'marks' ? PAYMENT_MARKS.find((m) => m.match.test(label))?.svg : undefined

  return (
    <ul data-block-id={id} className="m-0 flex list-none flex-wrap items-center gap-2 p-0">
      {shown.map((m, i) => {
        const mark = markOf(m.label)
        const box = LOOK[look ?? 'pills'] ?? PILL
        return mark ? (
          <li
            // biome-ignore lint/suspicious/noArrayIndexKey: methods have no id; the editor orders them by position.
            key={i}
            className={box}
          >
            <span className="sr-only">{m.label}</span>
            <span
              aria-hidden
              className="block size-full [&>svg]:block [&>svg]:size-full!"
              // Our own fixed marks (`payment-marks.ts`), never merchant input.
              // biome-ignore lint/security/noDangerouslySetInnerHtml: static logo data
              dangerouslySetInnerHTML={{ __html: mark }}
            />
          </li>
        ) : (
          // biome-ignore lint/suspicious/noArrayIndexKey: methods have no id; the editor orders them by position.
          <li key={i} className={box}>
            {m.label}
          </li>
        )
      })}
    </ul>
  )
}
