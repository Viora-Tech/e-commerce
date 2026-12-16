'use client'

import { useEffect, useState } from 'react'
import { whatsappHref } from '../../../sections/main-product-settings'
import { useBuyState } from '../../blocks-theme/use-buy-state'
import ProductTrustBadges from '../../product-trust-badges'
import { LIT_TRUST } from '../product-page-styles'

export type KitProductTrustProps = {
  tiles: { icon: string; label: string }[]
  askLabel: string
  /** The WhatsApp number with its country code; blank leaves the row out. */
  askNumber: string
  /** The message it starts with; `[product]` becomes the product's name. */
  askMessage: string
}

/**
 * Short promises as a grid of tiles, with a WhatsApp row under them that opens a chat about this
 * product. A tile that promises dispatch ("Ships within 2 days") is left out while the picked
 * variant cannot be sent: sold out, on pre-order or not launched.
 */
export default function KitProductTrust({
  tiles,
  askLabel,
  askNumber,
  askMessage,
}: KitProductTrustProps) {
  // Hooks
  const { product, noDispatch } = useBuyState()
  const [origin, setOrigin] = useState('')

  // The link carries the whole address, known only in the browser.
  useEffect(() => setOrigin(window.location.origin), [])

  // Render logic
  const pageUrl = `${origin}/products/${product?.handle ?? ''}`
  const ask = whatsappHref(askNumber, askMessage, product?.title ?? '', pageUrl)

  return (
    <div className={`w-full empty:hidden ${LIT_TRUST}`}>
      <ProductTrustBadges
        badges={tiles}
        noDispatch={noDispatch}
        whatsappHref={askLabel ? ask : null}
        whatsappLabel={askLabel}
        layout="grid"
      />
    </div>
  )
}
