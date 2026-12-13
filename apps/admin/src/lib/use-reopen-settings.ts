'use client'

import { useEffect, useRef } from 'react'
import { useCustomizePuck } from './customize-puck'

/** The bit of Puck's selection this compares: only whether it is the same pick. */
type Selector = { index: number; zone?: string | undefined } | null | undefined

/**
 * Whether a selection opens the settings panel again: any new pick, even of the block already
 * picked (each click dispatches a fresh `itemSelector`), but not a deselect and not a render
 * where nothing was picked.
 */
export function reopensSettings(previous: Selector, next: Selector): boolean {
  return next != null && next !== previous
}

/**
 * Shopify-style: closing the settings panel (its X or the collapse arrow) lasts only until the
 * next pick. A canvas click, a Layers row or `?section=` opens it again, the same block too.
 * Mounted once inside `<Puck>` by `CustomizeLayout`, which owns the panel's open state.
 */
export function useReopenSettings(open: boolean, reopen: () => void): void {
  const selector = useCustomizePuck((s) => s.appState.ui.itemSelector) as Selector
  const last = useRef(selector)
  useEffect(() => {
    const picked = reopensSettings(last.current, selector)
    last.current = selector
    if (picked && !open) reopen()
  })
}
