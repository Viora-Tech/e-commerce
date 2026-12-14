'use client'

import DeliveryCheckerBlock, {
  type DeliveryCheckerContext,
} from '../../app-blocks/delivery-checker-block'
import { blocksProductContent as copy } from '../../data/blocks-theme-product'
import BlocksCardHint from './blocks-card-hint'
import { DELIVERY } from './blocks-pdp-styles'

type BlocksPdpDeliveryProps = {
  heading?: string | undefined
  /** The storefront's PIN code check (`appBlockContext.deliveryChecker`); unset in the editor. */
  context?: DeliveryCheckerContext | undefined
  editing?: boolean | undefined
}

/**
 * The delivery estimate: the store's existing PIN code check (the Delivery checker app block,
 * on the store's active shipping connection), drawn on the Blocks tokens.
 */
export default function BlocksPdpDelivery({
  heading,
  context,
  editing = false,
}: BlocksPdpDeliveryProps) {
  // Early returns
  if (!context) return editing ? <BlocksCardHint text={copy.hints.noDelivery} /> : null

  return (
    <div className={DELIVERY.root} data-slot="delivery-estimate">
      <DeliveryCheckerBlock
        context={context}
        copy={{ ...copy.delivery, heading: heading || copy.delivery.heading }}
      />
    </div>
  )
}
