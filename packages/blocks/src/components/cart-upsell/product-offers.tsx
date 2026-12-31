'use client'

import { useState, useTransition } from 'react'
import { cartUpsellDrawerContent } from '../../data/cart-upsell-drawer'
import { announceCartAdded } from '../../store-actions'
import { drawerStyleVars, MUTED_TEXT } from './cart-upsell-styles'
import type { DrawerLook, DrawerTheme } from './cart-upsell-types'
import type { ProductOffersData } from './offer-types'
import ProductOffersBreaks from './product-offers-breaks'
import ProductOffersBundle from './product-offers-bundle'

/** What the host does with an offer's Add; resolves with an error message, or null when added. */
export type ProductOfferAdd =
  | { kind: 'bundle'; offerId: string; productId: string; variantIds: string[] }
  | {
      kind: 'quantity_break'
      offerId: string
      productId: string
      variantId: string
      quantity: number
    }

type ProductOffersProps = {
  data: ProductOffersData
  /** The cart drawer's look, so the offers match it. */
  look: DrawerLook
  /** An imported theme's colours; left out, the page's theme variables. */
  theme?: DrawerTheme | null | undefined
  onAdd: (add: ProductOfferAdd) => Promise<string | null>
}

const copy = cartUpsellDrawerContent.offers

/**
 * The Cart drawer & upsells app's product page offers, under the buy button (or where the
 * merchant put the app block): quantity breaks and frequently bought together, in separate
 * cards. Adding goes through the host's server action, which re-checks the offer and opens the
 * drawer; nothing here works out a price.
 */
export default function ProductOffers({ data, look, theme, onAdd }: ProductOffersProps) {
  // Hooks
  const [pending, startTransition] = useTransition()
  const [message, setMessage] = useState<string | null>(null)

  // Event handlers
  const handleAdd = (add: ProductOfferAdd) =>
    startTransition(async () => {
      const failed = await onAdd(add)
      setMessage(failed ?? copy.added)
      // The cart drawer opens with the new lines (Settings › Open on add).
      if (!failed) announceCartAdded({ button: document.activeElement })
    })

  // Render logic
  return (
    <div
      className="cu-offers my-4 flex flex-col gap-3 text-left antialiased"
      style={drawerStyleVars(look, theme)}
      aria-busy={pending || undefined}
    >
      {data.breaks ? (
        <ProductOffersBreaks
          breaks={data.breaks}
          pending={pending}
          onAdd={(variantId, quantity) =>
            handleAdd({
              kind: 'quantity_break',
              offerId: data.breaks?.id ?? '',
              productId: data.productId,
              variantId,
              quantity,
            })
          }
        />
      ) : null}
      {data.bundle ? (
        <ProductOffersBundle
          bundle={data.bundle}
          pending={pending}
          onAdd={(variantIds) =>
            handleAdd({
              kind: 'bundle',
              offerId: data.bundle?.id ?? '',
              productId: data.productId,
              variantIds,
            })
          }
        />
      ) : null}
      {message ? (
        <p className={`${MUTED_TEXT} m-0`} role="status">
          {message}
        </p>
      ) : null}
    </div>
  )
}
