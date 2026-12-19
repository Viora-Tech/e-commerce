import * as SecureStore from 'expo-secure-store'
import { useSyncExternalStore } from 'react'
import { addRecent, NO_RECENT, parseRecent, type RecentCache } from './recent-list'

/*
 * Recent searches stay on this phone, in the keychain (they can be a customer's name or number),
 * for the store they were typed in: opening another store starts over, logging out clears them.
 */

const KEY = 'koomerce.recentSearches'
const NONE: string[] = []

let cache: RecentCache | null = null
let reading: Promise<void> | null = null
const listeners = new Set<() => void>()

function set(next: RecentCache) {
  cache = next
  for (const l of listeners) l()
}

function read(): Promise<void> {
  reading ??= SecureStore.getItemAsync(KEY)
    .catch(() => null)
    .then((saved) => {
      // Something saved or cleared in the meantime wins.
      if (cache === null) set(parseRecent(saved))
    })
  return reading
}

/** Remembers a search that found something. */
export async function rememberSearch(store: string, term: string): Promise<void> {
  await read()
  const before = cache?.store === store ? cache.terms : NONE
  const terms = addRecent(before, term)
  if (terms[0] === before[0] && terms.length === before.length) return
  set({ store, terms })
  await SecureStore.setItemAsync(KEY, JSON.stringify({ store, terms }))
}

/** The Clear button, and logging out. */
export async function clearRecentSearches(): Promise<void> {
  set(NO_RECENT)
  await SecureStore.deleteItemAsync(KEY)
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  read().catch(() => undefined)
  return () => listeners.delete(listener)
}

/** The terms searched last in this store, newest first. */
export function useRecentSearches(store: string | null | undefined): string[] {
  const current = useSyncExternalStore(
    subscribe,
    () => cache,
    () => cache,
  )
  return store && current?.store === store ? current.terms : NONE
}
