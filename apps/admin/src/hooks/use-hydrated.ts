'use client'

import { useSyncExternalStore } from 'react'

const subscribe = () => () => {}

/**
 * False on the server and during hydration, true from the first client render after it. For
 * text only the browser can produce the same way twice, such as `Intl.DisplayNames` country
 * names: Node's ICU and each browser's name some regions differently ("Hong Kong SAR China"
 * against "Hong Kong"), and a server-rendered list of them fails hydration (React #418).
 */
export function useHydrated(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => true,
    () => false,
  )
}
