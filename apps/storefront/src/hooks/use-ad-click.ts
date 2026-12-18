'use client'

import { useEffect } from 'react'
import { forgetAdClick, rememberAdClick } from '@/lib/pixels/ad-click'

/**
 * Keeps a Meta ad click (`fbclid` in the landing URL) or a Google Ads click (`gclid`) in this browser until the shopper answers
 * the banner, so a yes on a later page still ties the visit to the ad (`lib/pixels/ad-click.ts`).
 * Nothing is sent anywhere here. A no to marketing deletes it. `marketing` is the answer that
 * counts now: null while unanswered.
 */
export function useAdClick(marketing: boolean | null): void {
  useEffect(() => {
    if (marketing === false) forgetAdClick()
    else rememberAdClick(window.location.href)
  }, [marketing])
}
