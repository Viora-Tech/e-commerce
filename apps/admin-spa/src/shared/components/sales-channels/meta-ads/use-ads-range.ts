'use client'

import type { HomeRange } from '@/lib/home-range'
import { adsRangeOf, withRange } from '@/lib/meta-ads'
import { usePathname, useRouter, useSearchParams } from '@/lib/navigation'

/** The Ads results range, kept in `?from=&to=` so every page and a reload keep the same days. */
export function useAdsRange(): [HomeRange, (range: HomeRange) => void] {
  const params = useSearchParams()
  const router = useRouter()
  const pathname = usePathname()
  const range = adsRangeOf(params)
  const set = (next: HomeRange) => router.replace(withRange(pathname, next), { scroll: false })
  return [range, set]
}
