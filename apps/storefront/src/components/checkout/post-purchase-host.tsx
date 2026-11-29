'use client'

import { type PostPurchaseData, PostPurchaseOffer } from '@commerce/blocks/cart-upsell'
import { postPurchaseAddAction } from '@/lib/cart-offer-actions'
import { CK_BUTTON_PRIMARY, CK_CARD } from '@/lib/checkout-classes'

type PostPurchaseHostProps = {
  data: PostPurchaseData
  orderNumber: number
  /** The order's view token, which proves access to it. */
  viewToken: string
}

/**
 * The Cart drawer app's post-purchase offer on the order page, in checkout's own card and
 * button style. The add goes through `postPurchaseAddAction` with the order's view token.
 */
export default function PostPurchaseHost({ data, orderNumber, viewToken }: PostPurchaseHostProps) {
  // Event handlers
  const handleAdd = (variantId: string) => postPurchaseAddAction(orderNumber, viewToken, variantId)

  // Render logic
  return (
    <div className={`${CK_CARD} p-5`}>
      <PostPurchaseOffer
        data={data}
        onAdd={handleAdd}
        buttonClass={`${CK_BUTTON_PRIMARY} h-10! w-auto! shrink-0 px-4! text-[0.875rem]!`}
      />
    </div>
  )
}
