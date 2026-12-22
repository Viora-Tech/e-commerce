import ItemPicture from '@/components/account/item-picture'
import CheckoutIcon from '@/components/checkout/checkout-icon'
import { returnsPageContent } from '@/data/returns-page'
import { CK_CARD } from '@/lib/checkout-classes'
import type { ReturnsItem, ReturnsOrderView } from '@/lib/returns-choices'
import type { ReturnsDraft } from '@/lib/returns-draft'
import ReturnsMoney from './returns-money'

type ReturnsReviewProps = {
  view: ReturnsOrderView
  picked: ReturnsItem[]
  draft: ReturnsDraft
}

const copy = returnsPageContent
const BOX = `${CK_CARD} flex flex-col gap-3 p-4 sm:p-5`

/** Step 5 (Figma 1418:375): the items and why, the money, and the free pickup. */
export default function ReturnsReview({ view, picked, draft }: ReturnsReviewProps) {
  // Render logic
  const kind = draft.kind ?? 'refund'
  const why =
    kind === 'refund'
      ? view.reasons.find((r) => r.code === draft.reason)?.label
      : kind === 'warranty'
        ? view.problems.find((p) => p.code === draft.problem)?.label
        : null
  const swap = picked[0]?.swaps.find((s) => s.variantId === draft.variantId)?.title ?? null

  return (
    <div className="flex flex-col gap-4">
      <ul className={BOX}>
        {picked.map((i) => (
          <li key={i.lineId} className="flex items-center gap-3.5">
            <ItemPicture src={i.imageUrl} />
            <span className="flex min-w-0 flex-col gap-0.5">
              <span className="text-[0.9375rem] font-semibold wrap-anywhere">{i.title}</span>
              <span className="text-[0.75rem] text-ck-muted">
                {[copy.what.kinds[kind].title, why].filter(Boolean).join(' · ')}
              </span>
            </span>
          </li>
        ))}
      </ul>
      <div className={BOX}>
        <ReturnsMoney kind={kind} picked={picked} fee={view.refundFee} swapTitle={swap} />
      </div>
      <div className={`${BOX} flex-row! items-center`}>
        <CheckoutIcon name="truck" className="size-5.5 shrink-0 text-ck-accent-lift" />
        <span className="flex min-w-0 flex-col">
          <span className="text-[0.9375rem] font-semibold">{copy.review.pickup}</span>
          <span className="text-[0.75rem] text-ck-muted">{copy.review.pickupBody}</span>
        </span>
      </div>
    </div>
  )
}
