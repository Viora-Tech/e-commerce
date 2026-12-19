import { normaliseAccent } from '@commerce/core/admin-accent'
import * as SecureStore from 'expo-secure-store'
import { useSyncExternalStore } from 'react'

/** Light, dark, or whatever the phone is set to. */
export type ThemeMode = 'light' | 'dark' | 'system'

type AccentCache = {
  /** The store the app was last in, so the first paint already has its colour. */
  last: string | null
  /** Each store's accent by organization id; null is the neutral default. */
  byStore: Record<string, string | null>
}

export type AppearanceState = { loaded: boolean; mode: ThemeMode; accent: string | null }

const MODE_KEY = 'koomerce.themeMode'
const ACCENT_KEY = 'koomerce.accents'
/** The keychain keeps small values only; more stores than this start over. */
const MAX_STORES = 20

const NO_ACCENTS: AccentCache = { last: null, byStore: {} }

let accents: AccentCache = NO_ACCENTS
let state: AppearanceState = { loaded: false, mode: 'system', accent: null }
const listeners = new Set<() => void>()

function update(next: Partial<AppearanceState>) {
  state = { ...state, ...next }
  for (const l of listeners) l()
}

function parseAccents(saved: string | null): AccentCache {
  if (!saved) return NO_ACCENTS
  try {
    const read = JSON.parse(saved) as Partial<AccentCache>
    return { last: read.last ?? null, byStore: { ...read.byStore } }
  } catch {
    return NO_ACCENTS
  }
}

const accentOf = (cache: AccentCache) =>
  cache.last ? normaliseAccent(cache.byStore[cache.last]) : null

/** Reads the saved look once at start-up, before the splash goes; never throws. */
export async function loadAppearance(): Promise<void> {
  const [mode, saved] = await Promise.all([
    SecureStore.getItemAsync(MODE_KEY).catch(() => null),
    SecureStore.getItemAsync(ACCENT_KEY).catch(() => null),
  ])
  accents = parseAccents(saved)
  update({
    loaded: true,
    mode: mode === 'light' || mode === 'dark' ? mode : 'system',
    accent: accentOf(accents),
  })
}

/** Saves the colour mode on this phone (the admin saves it per device too). */
export async function setThemeMode(mode: ThemeMode): Promise<void> {
  update({ mode })
  await SecureStore.setItemAsync(MODE_KEY, mode)
}

async function saveAccents(next: AccentCache): Promise<void> {
  accents = next
  const accent = accentOf(next)
  if (accent !== state.accent) update({ accent })
  await SecureStore.setItemAsync(ACCENT_KEY, JSON.stringify(next))
}

/** The app is in this store now: paint its last known colour until the server answers. */
export async function openStoreAccent(organizationId: string): Promise<void> {
  if (accents.last === organizationId) return
  await saveAccents({ ...accents, last: organizationId })
}

/** The colour the server gives for a store (`appearance.get` › `effective`). */
export async function rememberAccent(organizationId: string, accent: string | null): Promise<void> {
  const known = accents.byStore
  if (accents.last === organizationId && known[organizationId] === accent) return
  const keep = Object.keys(known).length < MAX_STORES ? known : {}
  await saveAccents({ last: organizationId, byStore: { ...keep, [organizationId]: accent } })
}

/** Log out: the stores' colours are forgotten; the colour mode belongs to the phone and stays. */
export async function clearAccents(): Promise<void> {
  accents = NO_ACCENTS
  update({ accent: null })
  await SecureStore.deleteItemAsync(ACCENT_KEY)
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function useAppearanceState(): AppearanceState {
  return useSyncExternalStore(
    subscribe,
    () => state,
    () => state,
  )
}
