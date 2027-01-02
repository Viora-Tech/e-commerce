/**
 * The last shell the member saw (sidebar, store switcher, counts), kept in localStorage so a
 * repeat visit paints the real sidebar at once while the fresh copy is read in the background.
 *
 * Only what the shell draws is kept: the member's id, name and picture (no email, no session id
 * or token), the stores, `store.shell` and the store's address. One entry, tagged with the
 * member's id and a version; older than a week, another version or broken: thrown away. It is
 * removed on sign-out, sign-in and store switch (shell-boot.ts) and when the session is gone.
 */
import { StandardRPCJsonSerializer } from '@orpc/client/standard'
import type { ShellData } from './shell-queries'

export const SHELL_CACHE_KEY = 'koomerce.admin.shell'
export const SHELL_CACHE_VERSION = 1
export const SHELL_CACHE_MAX_AGE = 7 * 24 * 60 * 60_000

type Stored = { v: number; savedAt: number; userId: string; json: unknown; meta: unknown[] }
type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

const serializer = new StandardRPCJsonSerializer()

/** The browser's localStorage, or null where there is none (server, private mode refusing it). */
export function browserStorage(): Store | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage
  } catch {
    return null
  }
}

/** The shell data with everything the sidebar does not need taken out. */
export function stripForCache(data: ShellData): ShellData {
  const { user, session } = data.session
  return {
    session: {
      user: { id: user.id, name: user.name, email: '', image: user.image ?? null },
      session: { id: '', activeOrganizationId: session.activeOrganizationId ?? null },
    },
    stores: data.stores.map((s) => ({ id: s.id, name: s.name, slug: s.slug })),
    shell: data.shell,
    storefrontUrl: data.storefrontUrl,
  }
}

export function saveShellCache(data: ShellData, storage = browserStorage(), now = Date.now()) {
  if (!storage) return
  try {
    const [json, meta] = serializer.serialize(stripForCache(data))
    const entry: Stored = {
      v: SHELL_CACHE_VERSION,
      savedAt: now,
      userId: data.session.user.id,
      json,
      meta,
    }
    storage.setItem(SHELL_CACHE_KEY, JSON.stringify(entry))
  } catch {
    // Full or refused: the next visit reads the shell from the server, as before.
  }
}

export function clearShellCache(storage = browserStorage()) {
  try {
    storage?.removeItem(SHELL_CACHE_KEY)
  } catch {
    // Nothing to clear.
  }
}

/** The kept shell, or null (none, another version, older than a week, or not valid any more). */
export function readShellCache(
  storage = browserStorage(),
  now = Date.now(),
): { data: ShellData; savedAt: number } | null {
  if (!storage) return null
  let raw: string | null
  try {
    raw = storage.getItem(SHELL_CACHE_KEY)
  } catch {
    return null
  }
  if (!raw) return null
  try {
    const entry = JSON.parse(raw) as Stored
    const fresh =
      typeof entry.savedAt === 'number' &&
      entry.savedAt <= now &&
      now - entry.savedAt < SHELL_CACHE_MAX_AGE
    if (entry.v !== SHELL_CACHE_VERSION || !fresh) throw new Error('old')
    const data = serializer.deserialize(entry.json, (entry.meta ?? []) as never) as ShellData
    if (
      !data?.session?.user?.id ||
      data.session.user.id !== entry.userId ||
      !Array.isArray(data.stores)
    )
      throw new Error('broken')
    // The active store must be one of the kept stores (a switch the entry missed).
    const activeId = data.session.session.activeOrganizationId ?? null
    if (activeId && !data.stores.some((s) => s.id === activeId)) throw new Error('store')
    return { data, savedAt: entry.savedAt }
  } catch {
    clearShellCache(storage)
    return null
  }
}
