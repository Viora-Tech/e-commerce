import {
  type FooterMenuBlock,
  footerMenuColumns,
  legacyFooterMenuBlocks,
} from '@commerce/core/navigation'
import { useEffect, useState } from 'react'
import { api } from '@/lib/api-client'

/**
 * The store's menus as Customize needs them: the footer Menu block's picker, the words of each
 * menu (so a click on "Mousepads" in the canvas selects its column), and the old Navigation
 * setting's footer menus, moved into Menu blocks when a footer saved before them is loaded.
 * Fetched once per editor session and shared. Plain logic plus one small hook.
 */

export type StoreMenu = NonNullable<Awaited<ReturnType<typeof api.navigation.get>>>
/** A collection's handle and title: list blocks that point at a collection are named by its title. */
export type StoreCollection = { handle: string; title: string }
export type StoreMenus = {
  menus: StoreMenu[]
  footerHandles: string[]
  collections: StoreCollection[]
}

let pending: Promise<StoreMenus> | null = null
let loaded: StoreMenus | null = null
/** Everyone showing the menus, told when they are read again. */
const listeners = new Set<(menus: StoreMenus) => void>()

/** The store's collections (handle and title); none when they cannot be read. */
const loadCollections = (): Promise<StoreCollection[]> =>
  api.collections
    .list()
    .then((rows) => rows.map((c) => ({ handle: c.handle, title: c.title })))
    .catch(() => [])

/** The store's menus, its footer setting and collections; an empty answer when unreadable. */
export function loadStoreMenus(): Promise<StoreMenus> {
  pending ??= Promise.all([api.navigation.list(), api.navigation.settings(), loadCollections()])
    // The list carries no links; a store has a handful of menus, each read with its links.
    .then(async ([rows, settings, collections]) => {
      const menus = await Promise.all(rows.map((row) => api.navigation.get({ id: row.id })))
      loaded = {
        menus: menus.filter((m): m is StoreMenu => m != null),
        footerHandles: settings.footer,
        collections,
      }
      return loaded
    })
    .catch(() => {
      pending = null
      return { menus: [], footerHandles: [], collections: [] }
    })
  return pending
}

/** Reads the menus again and updates every field showing them; an unreadable answer changes nothing. */
export async function refreshStoreMenus(): Promise<void> {
  const before = loaded
  pending = null
  const next = await loadStoreMenus()
  if (next.menus.length === 0 && before) {
    loaded = before
    return
  }
  for (const listener of listeners) listener(next)
}

/** The menus once loaded (null while loading). */
export function useStoreMenus(): StoreMenus | null {
  const [menus, setMenus] = useState<StoreMenus | null>(loaded)
  useEffect(() => {
    let active = true
    void loadStoreMenus().then((m) => active && setMenus(m))
    listeners.add(setMenus)
    return () => {
      active = false
      listeners.delete(setMenus)
    }
  }, [])
  return menus
}

const byHandle = (menus: readonly StoreMenu[]) => new Map(menus.map((m) => [m.handle, m]))

/** The Menu blocks that draw what the footer drew before it had any (the Navigation setting). */
export function legacyMenuBlocks(store: StoreMenus): FooterMenuBlock[] {
  return legacyFooterMenuBlocks(store.footerHandles, byHandle(store.menus))
}

/** A Menu block's words and links (the heading and links its column draws), for canvas clicks. */
export function menuWords(
  store: StoreMenus | null,
  block: FooterMenuBlock,
): { texts: string[]; links: string[] } {
  if (!store) return { texts: [], links: [] }
  const column = footerMenuColumns([block], byHandle(store.menus))[0]
  if (!column) return { texts: [], links: [] }
  return {
    texts: [column.heading, ...column.links.map((l) => l.label)],
    links: column.links.map((l) => l.href),
  }
}

/**
 * A list item's name taken from the store (`itemBlockRows`' `nameOf`): a footer Menu block reads
 * as its menu ("Shop"), or the parent item it stands for; a Collection list block reads as its
 * collection's title ("Mousepads"). Null for anything else, or when the menu or collection is
 * missing or not loaded yet (the caller then numbers it, "Collection 2").
 */
export function storeItemName(
  store: StoreMenus | null,
  sectionType: string,
  list: string,
  item: Record<string, unknown>,
): string | null {
  if (!store) return null
  if (sectionType === 'Footer' && list === 'menus') {
    const column = footerMenuColumns([item], byHandle(store.menus))[0]
    return column?.heading || null
  }
  if (sectionType === 'CollectionList' && list === 'handles') {
    const handle = typeof item.handle === 'string' ? item.handle.trim() : ''
    if (!handle) return null
    return store.collections.find((c) => c.handle === handle)?.title || null
  }
  return null
}
