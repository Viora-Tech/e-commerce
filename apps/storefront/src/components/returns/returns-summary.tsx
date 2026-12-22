import ItemPicture from '@/components/account/item-picture'
import { returnsPageContent } from '@/data/returns-page'
import { ACCOUNT_CARD_TITLE } from '@/lib/account-classes'
import { CK_CARD } from '@/lib/checkout-classes'
import type { ReturnsItem, ReturnsOrderView } from '@/lib/returns-choices'
import type { ReturnsDraft } from '@/lib/returns-draft'
import ReturnsMoney from './returns-money'

type ReturnsSummaryProps = {
  view: ReturnsOrderView
  picked: ReturnsItem[]
  draft: ReturnsDraft
}

const copy = returnsPageContent

/** The desktop "Summary" card beside steps 3 and 4 (Figma 1420:163, second frame). */
export default function ReturnsSummary({ view, picked, draft }: ReturnsSummaryProps) {
  // Render logic
  const swap = picked[0]?.swaps.find((s) => s.variantId === draft.variantId)?.title ?? null

  return (
    <aside className={`${CK_CARD} sticky top-6 flex flex-col gap-4 p-5`}>
      <h2 className={ACCOUNT_CARD_TITLE}>{copy.review.summary}</h2>
      {picked.map((i) => (
        <div key={i.lineId} className="flex items-center gap-3">
          <ItemPicture src={i.imageUrl} />
          <span className="text-[0.875rem] font-semibold wrap-anywhere">{i.title}</span>
        </div>
      ))}
      {draft.kind && picked.length > 0 ? (
        <ReturnsMoney kind={draft.kind} picked={picked} fee={view.refundFee} swapTitle={swap} />
      ) : null}
    </aside>
  )
}
