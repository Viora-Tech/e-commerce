'use client'

import { type ReactNode, startTransition, useEffect, useState } from 'react'
import { createPortal } from 'react-dom'

type LiquidProductOffersProps = {
  /** Also place the offers under an imported theme's product form when it has no app block. */
  autoPlace: boolean
  children: ReactNode
}

/** The slot a bundle app's block (Kaching, Bundler…) left in an imported theme's Liquid. */
const SLOT = '[data-commerce-app-block="product-offers"]'
/** The box this component adds under the theme's product form. */
const BOX = 'cu-offers-host'

/** Where the offers go: the app block's slot, else (auto place) a box after the product form. */
function findTarget(autoPlace: boolean, held: HTMLElement | null): HTMLElement | null {
  if (held?.isConnected) return held
  const slot = document.querySelector<HTMLElement>(SLOT)
  if (slot) return slot
  if (!autoPlace) return null
  const existing = document.getElementById(BOX)
  if (existing) return existing
  const form = document.querySelector<HTMLFormElement>(
    'main form[action*="/cart/add"], form[action*="/cart/add"][id^="product-form"]',
  )
  if (!form) return null
  const box = document.createElement('div')
  box.id = BOX
  form.insertAdjacentElement('afterend', box)
  return box
}

/**
 * The Cart drawer app's product offers on an imported (Liquid) theme's product page: drawn
 * where the theme had a bundle app's block, else under the theme's add to cart form. Our own
 * themes draw them in the buy box instead, so on those pages this finds nothing and renders
 * nothing. The theme's markup can change after this mounts, so the place is found again then.
 */
export default function LiquidProductOffers({ autoPlace, children }: LiquidProductOffersProps) {
  // Hooks
  const [target, setTarget] = useState<HTMLElement | null>(null)
  useEffect(() => {
    // A transition: what it shows may still be on its way (`lib/section-parts.ts`), and the page
    // around it must not wait or blink for it.
    const sync = () => startTransition(() => setTarget((held) => findTarget(autoPlace, held)))
    sync()
    const observer = new MutationObserver(sync)
    observer.observe(document.body, { childList: true, subtree: true })
    return () => observer.disconnect()
  }, [autoPlace])

  // Early returns
  if (!target) return null

  return createPortal(children, target)
}
