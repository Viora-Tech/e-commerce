import { useSyncExternalStore } from 'react'
import type { Kept } from '@/lib/kept'

/** One kept value (lib/kept.ts), drawn again whenever it changes. */
export function useKept<T>(store: Kept<T>, id: string): T {
  return useSyncExternalStore(store.subscribe, () => store.get(id))
}
