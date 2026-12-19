'use client'

import { useEffect } from 'react'
import {
  type GooglePurchaseOrder,
  googlePurchaseParams,
  googlePurchaseSentKey,
} from '@/lib/google-purchase'

type GooglePurchaseProps = {
  /** A real new sale (not a test order, a draft or a no-sale order); the page decides. */
  order: GooglePurchaseOrder
}

type GtagWindow = Window & { gtag?: (...args: unknown[]) => void }

/** gtag.js loads lazily (`TrackingTags`), so wait for it this long, checking every half second. */
const WAIT_MS = 60_000
const EVERY_MS = 500

function alreadySent(key: string): boolean {
  try {
    return localStorage.getItem(key) !== null
  } catch {
    return false
  }
}

function markSent(key: string) {
  try {
    localStorage.setItem(key, String(Date.now()))
  } catch {
    // Private mode: Google still drops a repeat by its transaction id.
  }
}

/**
 * Sends the order to Google as a gtag `purchase` (GA4, and the Google Ads tag when configured),
 * once per order in this browser. `window.gtag` exists only when `TrackingTags` loaded a Google
 * tag the shopper's consent allows (GA4 after a yes to analytics, Ads after a yes to marketing),
 * so without consent or without a Google tag nothing is sent.
 */
export default function GooglePurchase({ order }: GooglePurchaseProps) {
  // Hooks
  // biome-ignore lint/correctness/useExhaustiveDependencies: once per order
  useEffect(() => {
    const key = googlePurchaseSentKey(order.id)
    if (alreadySent(key)) return
    const started = Date.now()
    const send = () => {
      const gtag = (window as GtagWindow).gtag
      if (typeof gtag !== 'function') return false
      if (alreadySent(key)) return true
      gtag('event', 'purchase', googlePurchaseParams(order))
      markSent(key)
      return true
    }
    if (send()) return
    const timer = window.setInterval(() => {
      if (send() || Date.now() - started > WAIT_MS) window.clearInterval(timer)
    }, EVERY_MS)
    return () => window.clearInterval(timer)
  }, [order.id])

  // Render logic
  return null
}
