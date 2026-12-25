/**
 * Two of Next's own storefront pages on a plain page, between the theme's header and footer:
 * the collections list (`app/-s/[storeId]/collections/page.tsx`, no theme template) and the 404's
 * `MainNotFound` (`app/-s/[storeId]/not-found.tsx`).
 *
 * Rust's copy is `apps/storefront-rs/src/pages/render/own/pages.rs`; both write the same bytes.
 */
import { iconSvg } from '@commerce/blocks/plain-product'
import { collectionsContent } from '@/data/collections'
import { notFoundContent } from '@/data/search'
import { esc } from '../main-product/html'

export type PlainCollectionTile = {
  handle: string
  title: string
  imageUrl: string | null
  productCount: number
}

/** The collections list: title, intro, one tile per active collection (A to Z). */
export function collectionsIndexHtml(tiles: PlainCollectionTile[]): string {
  const copy = collectionsContent
  const list =
    tiles.length === 0
      ? `<p class="text-body">${esc(copy.emptyIndex)}</p>`
      : `<ul class="collection-list__grid collection__index-grid">${tiles
          .map(
            (c) =>
              `<li><a href="${esc(`/collections/${c.handle}`)}" class="collection-list__card"><span class="collection-list__media">${c.imageUrl ? `<img alt="" loading="lazy" width="480" height="480" decoding="async" src="${esc(c.imageUrl)}"/>` : ''}</span><span class="collection-list__info"><span class="collection-list__text"><span class="collection-list__title">${esc(c.title)}</span><span class="collection-list__count">${esc(copy.productCount(c.productCount))}</span></span>${iconSvg('arrow-right', 16)}</span></a></li>`,
          )
          .join('')}</ul>`
  return `<section class="section-collection page-width"><header class="collection__header"><h1 class="collection__title">${esc(copy.indexTitle)}</h1><p class="collection__description">${esc(copy.indexIntro)}</p></header>${list}</section>`
}

/** `MainNotFound`: the code, the empty state with a search box and the way back to the shop. */
export function notFoundMainHtml(): string {
  const copy = notFoundContent
  return `<section class="not-found page-width"><p class="not-found__code" aria-hidden="true">404</p><div class="empty-state"><p class="empty-state__title"><span class="not-found__title">${esc(copy.title)}</span></p><p class="empty-state__body">${esc(copy.body)}</p><form action="/search" method="get" class="not-found__search">${iconSvg('search', 16)}<input type="search" name="q" placeholder="${esc(copy.searchPlaceholder)}" aria-label="${esc(copy.searchPlaceholder)}"/></form><a href="/collections/all" class="btn btn--primary empty-state__action">${esc(copy.cta)}</a></div></section>`
}
