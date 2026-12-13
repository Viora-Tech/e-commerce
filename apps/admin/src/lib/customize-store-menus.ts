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
export type StoreMenus = { menus: StoreMenu[]; footerHandles: string[] }

let pending: Promise<StoreMenus> | null = null
let loaded: StoreMenus | null = null

/** The store's menus and its footer setting; an empty answer when they cannot be read. */
export function loadStoreMenus(): Promise<StoreMenus> {
  pending ??= Promise.all([api.navigation.list(), api.navigation.settings()])
    // The list carries no links; a store has a handful of menus, each read with its links.
    .then(async ([rows, settings]) => {
      const menus = await Promise.all(rows.map((row) => api.navigation.get({ id: row.id })))
      loaded = {
        menus: menus.filter((m): m is StoreMenu => m != null),
        footerHandles: settings.footer,
      }
      return loaded
    })
    .catch(() => {
      pending = null
      return { menus: [], footerHandles: [] }
    })
  return pending
}

/** The menus once loaded (null while loading). */
export function useStoreMenus(): StoreMenus | null {
  const [menus, setMenus] = useState<StoreMenus | null>(loaded)
  useEffect(() => {
    let active = true
    void loadStoreMenus().then((m) => active && setMenus(m))
    return () => {
      active = false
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
 * as its menu ("Shop"), or the parent item it stands for; null for anything else.
 */
export function storeItemName(
  store: StoreMenus | null,
  sectionType: string,
  list: string,
  item: Record<string, unknown>,
): string | null {
  if (sectionType !== 'Footer' || list !== 'menus' || !store) return null
  const column = footerMenuColumns([item], byHandle(store.menus))[0]
  return column?.heading || null
}
