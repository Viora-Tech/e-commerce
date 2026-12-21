import type { DeliveryCheckerContext, DeliveryEstimateResult } from '@commerce/blocks'
import { DeliveryCheckerBlock } from '@commerce/blocks/app-parts'
import type { AppBlockDefinition } from '@commerce/plugins'
import { deliveryCheckerCopy as copy } from './copy'

function render(props: { puck?: { metadata?: Record<string, unknown> } }) {
  const context = (
    props.puck?.metadata?.appBlockContext as
      | { deliveryChecker?: DeliveryCheckerContext }
      | undefined
  )?.deliveryChecker
  return <DeliveryCheckerBlock context={context} copy={copy} />
}

/**
 * Shiprocket's storefront block: the PIN-code delivery checker, for a
 * merchant who wants it somewhere other than under the buy box. The estimate
 * itself always comes from the store's one active shipping provider (see
 * `estimateForPincode` in apps/storefront/src/lib/shipping.ts) via the
 * `estimate` action the product page route binds into
 * `appBlockContext.deliveryChecker` — this block does not call Shiprocket
 * directly. If both Delhivery and Shiprocket are installed, both apps list
 * this block (namespaced `delhivery/DeliveryChecker` and
 * `shiprocket/DeliveryChecker`); a merchant only needs to add one, since
 * either gives the same answer. See docs/plugins.md.
 */
export const deliveryCheckerBlocks: AppBlockDefinition[] = [
  {
    type: 'shiprocket/DeliveryChecker',
    label: 'Delivery checker',
    description: 'PIN code lookup that shows "Delivery by <date>".',
    icon: 'Truck',
    fields: {},
    defaultProps: {},
    render: render as unknown as AppBlockDefinition['render'],
  },
]

export type { DeliveryEstimateResult }
