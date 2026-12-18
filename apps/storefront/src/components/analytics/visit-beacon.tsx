'use client'

import { usePathname } from 'next/navigation'
import { useEffect } from 'react'
import { keptAdClick, keptGoogleClick, rememberAdClick } from '@/lib/pixels/ad-click'

type VisitBeaconProps = {
  /** True after a yes to analytics; flipping it sends the page again with cookies and source. */
  consented: boolean
  /** True after a yes to marketing too: an ad landing kept in this browser may go with the page. */
  adClicks: boolean
}

const BEACON_PATH = '/api/beacon'

/** The newest kept ad landing (Meta or Google) for the beacon; this page's own click is kept first. */
function keptLanding(): { url: string; at: number } | null {
  rememberAdClick(window.location.href)
  const landings = [keptAdClick(), keptGoogleClick()]
    .filter((c) => c?.landingUrl)
    .map((c) => ({ url: c?.landingUrl as string, at: c?.at as number }))
  return landings.sort((a, b) => b.at - a.at)[0] ?? null
}

/**
 * Sends one page-view beacon per navigation with the page URL and the
 * document referrer, so the server can tell where a session came from.
 * Without a yes to analytics the server counts the visit cookieless (totals
 * only). After a yes to both, an ad landing kept from before the yes goes
 * along, so the visit counts from the ad. Nothing is read back.
 */
export default function VisitBeacon({ consented, adClicks }: VisitBeaconProps) {
  // Hooks
  const pathname = usePathname()

  // One beacon per navigation, and again on a yes: pathname and consent are triggers, not inputs.
  // biome-ignore lint/correctness/useExhaustiveDependencies: re-run on every route change and consent change
  useEffect(() => {
    if (typeof navigator === 'undefined') return
    const adClick = consented && adClicks ? keptLanding() : null
    const body = JSON.stringify({
      href: window.location.href,
      referrer: document.referrer,
      ...(adClick ? { adClick } : {}),
    })
    if (navigator.sendBeacon) {
      navigator.sendBeacon(BEACON_PATH, new Blob([body], { type: 'application/json' }))
      return
    }
    void fetch(BEACON_PATH, {
      method: 'POST',
      keepalive: true,
      headers: { 'content-type': 'application/json' },
      body,
    })
  }, [pathname, consented, adClicks])

  // Render logic
  return null
}
