'use client'

import Icon from '../icon'
import type { DrawerData, DrawerLook } from './cart-upsell-types'

type CartDrawerDeliveryProps = {
  delivery: DrawerLook['delivery']
  deliveryBy: DrawerData['deliveryBy']
}

/**
 * "Get it by Fri, 3 Jan" at the top of the footer: the merchant's words with the latest day the
 * store's delivery estimate promises (worked out on the server). Nothing while off or unknown.
 */
export default function CartDrawerDelivery({ delivery, deliveryBy }: CartDrawerDeliveryProps) {
  // Early returns
  if (!delivery?.enabled || !deliveryBy || !delivery.text) return null

  // Render logic
  const [before = '', ...rest] = delivery.text.split('{date}')

  return (
    <p className="m-0 flex items-center justify-center gap-1.5 text-[0.8125rem] text-(--cu-ink)">
      <Icon name="shipping" size={14} />
      <span>
        {before}
        {rest.length > 0 ? (
          <>
            <time dateTime={deliveryBy.date} className="font-semibold">
              {deliveryBy.label}
            </time>
            {rest.join(deliveryBy.label)}
          </>
        ) : null}
      </span>
    </p>
  )
}
