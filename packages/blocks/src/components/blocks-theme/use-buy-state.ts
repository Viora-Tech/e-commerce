'use client'

import { msUntil } from '@commerce/dates'
import { useEffect, useState } from 'react'
import { variantOnPreorder } from '../../preorder-state'
import { useProductScope } from './blocks-product-scope'

/** A minute-granularity label needs no per-second tick; it still unlocks the button at launch. */
const TICK = 30_000

/**
 * Where the picked variant stands: on pre-order, counting down to its launch, or sold out. A
 * block that promises dispatch or a price to pay now stands down around `noDispatch`, as the
 * older product page does (`components/product-view.tsx`).
 */
export function useBuyState() {
  const scope = useProductScope()
  const launchAt = scope.product?.launchAt
  const [countdown, setCountdown] = useState(() => msUntil(launchAt))

  useEffect(() => {
    if (countdown <= 0) return
    const id = setInterval(() => setCountdown(msUntil(launchAt)), TICK)
    return () => clearInterval(id)
  }, [countdown, launchAt])

  const { product, variant } = scope
  const launching = countdown > 0
  const isPreorder = product && variant ? variantOnPreorder(product, variant) : false
  return {
    ...scope,
    countdown,
    launching,
    isPreorder,
    noDispatch: isPreorder || launching || !variant?.purchasable,
  }
}
