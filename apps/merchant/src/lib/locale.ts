import * as SecureStore from 'expo-secure-store'
import { useSyncExternalStore } from 'react'

/** The app's languages; Hindi overlays live in src/data/hi. */
export type Locale = 'en' | 'hi'

const KEY = 'koomerce.locale'
let current: Locale = 'en'
const listeners = new Set<() => void>()

/** Reads the saved language once at start-up. */
export async function loadLocale(): Promise<void> {
  const saved = await SecureStore.getItemAsync(KEY)
  if (saved === 'hi' || saved === 'en') setLocaleNow(saved)
}

function setLocaleNow(locale: Locale) {
  current = locale
  for (const l of listeners) l()
}

export async function setLocale(locale: Locale): Promise<void> {
  setLocaleNow(locale)
  await SecureStore.setItemAsync(KEY, locale)
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function useLocale(): Locale {
  return useSyncExternalStore(
    subscribe,
    () => current,
    () => current,
  )
}
