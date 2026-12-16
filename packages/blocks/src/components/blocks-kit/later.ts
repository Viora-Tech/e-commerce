import type { ReactNode } from 'react'
import type { SlotContent } from '../../slot-types'

/**
 * SOURCE OF TRUTH KEYWORDS: later pieces, tabs and slides loaded on demand, page weight
 * WHAT:  A Tabs group's other tabs and a Carousel's other slides stay out of the page when they
 *        hold whole products: their place is kept (`kit-later-piece.tsx`) and the storefront sends
 *        them drawn, all of one group in one request, just before a shopper gets there
 *        (`use-later-pieces.ts`). Words and pictures alone are not worth a request and stay in the page.
 * WHY:   Waimers' home page was 318 KB zipped, most of it tabs and slides nobody had opened.
 * WHERE: the storefront gives the loader through `metadata.loadLater`. The theme editor and its
 *        canvas never have one, so every tab and slide is in the page there.
 */

/** Draws these blocks of the page (by id) on the server and sends them. */
export type LaterLoader = (ids: string[]) => Promise<Record<string, ReactNode>>

/** Fired on a kept place (and up) once its blocks are in. */
export const PIECE_READY_EVENT = 'commerce:piece-ready'

/** Blocks that bring whole products with them. */
const HEAVY = new Set(['KitProduct', 'BlocksProductGrid'])

type Child = SlotContent[number]

const isChild = (value: unknown): value is Child =>
  !!value && typeof value === 'object' && typeof (value as Child).type === 'string'

/**
 * Whether a block, or any block inside it, brings products. A Product block whose product is gone
 * (looked up by now, nothing found) draws nothing, so it must not keep an empty place.
 */
export function holdsProducts(block: Child): boolean {
  if (block.type === 'KitProduct' && block.props.resolved === null) return false
  if (HEAVY.has(block.type)) return true
  return Object.values(block.props ?? {}).some(
    (value) => Array.isArray(value) && value.some((v) => isChild(v) && holdsProducts(v)),
  )
}
