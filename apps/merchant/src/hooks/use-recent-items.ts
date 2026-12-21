import { useEffect, useEffectEvent } from 'react'
import { type NewCodeItem, RECENT, recentItems, toItem } from '@/lib/new-code'
import type { StockFlow } from './use-stock-flow'

/** Keeps the products scanned since the scanner was opened, with their latest count. */
export function useRecentItems(flow: StockFlow, note: (item: NewCodeItem) => void) {
  const { found, added } = flow

  const noteFound = useEffectEvent(() => {
    if (found) note(toItem(found))
  })
  const noteAdded = useEffectEvent(() => {
    const item = recentItems.get(RECENT).find((i) => i.variantId === added?.variantId)
    if (item && added) note({ ...item, onHand: added.onHand })
  })

  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when another product is found
  useEffect(() => noteFound(), [found])
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when stock was added
  useEffect(() => noteAdded(), [added])
}
