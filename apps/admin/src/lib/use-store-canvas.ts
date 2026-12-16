'use client'

import type { TemplateKind } from '@commerce/core/theme'
import { useCallback, useEffect, useState } from 'react'
import type { ResourceKind, ResourceOption } from './customize-resource'
import { pathForRoute, routeForPath } from './storefront-route'

type Ref = { key: TemplateKind; suffix: string }

type StoreCanvasInput = {
  origin: string
  token: string
  ref: Ref
  /** The resource the picker has for the template's kind. */
  preview: {
    kind: ResourceKind | null
    selected: ResourceOption | null
    pickHandle: (kind: ResourceKind, handle: string, blog?: string) => void
    setSelected: (option: ResourceOption) => void
    /** The store's products: the first one's name gives the search page its first words. */
    cards: { title: string }[]
  }
  /** `?previewPath=` the editor was opened with. */
  initialPath: string | null
  /** Switches the editor to another template (the canvas followed a link to its page). */
  onTemplate: (ref: Ref) => void
}

/** Templates whose page the canvas can open without a page it was sent to. */
const OWN_PAGE = new Set<TemplateKind>([
  'home',
  'product',
  'collection',
  'page',
  'article',
  'cart',
  'search',
  'not_found',
])

const RESOURCE: Partial<Record<TemplateKind, ResourceKind>> = {
  product: 'product',
  collection: 'collection',
  page: 'page',
  article: 'article',
}

/** What `/search?q=` asks for; null for any other page. */
function termOf(page: string | null): string | null {
  const [path, query = ''] = (page ?? '').split('?', 2)
  return path === '/search' ? new URLSearchParams(query).get('q') : null
}

/** A word the store's search is sure to find something for. */
const firstWord = (title: string | undefined) => title?.trim().split(/\s+/)[0]?.toLowerCase() ?? ''

/**
 * The page the store-page canvas shows and how the editor follows it (Shopify's way: the
 * preview is the live page). The template being edited picks the page — its product, collection
 * or page from the resource picker — unless a link followed in the canvas (Inspector off) took it
 * elsewhere: then the editor switches to that page's template and resource, and keeps the page
 * the canvas is on (a blog, say, that no picker offers). Picking a template or resource by
 * hand goes back to the template's own page. The address bar carries the template, resource and
 * page (`previewPath`), so a reload opens the same page.
 */
export function useStoreCanvas({
  origin,
  token,
  ref,
  preview,
  initialPath,
  onTemplate,
}: StoreCanvasInput) {
  const [visited, setVisited] = useState<string | null>(initialPath)
  const [typedTerm, setTerm] = useState<string | null>(null)
  const selected = RESOURCE[ref.key] && preview.kind === RESOURCE[ref.key] ? preview.selected : null
  const page = pathForRoute(ref.key, ref.suffix, selected?.handle ?? null, selected?.blog)
  // The search page is previewed with words (Figma frame 83): the ones chosen, or searched in
  // the canvas, else one from the newest product's name.
  const term = termOf(visited) ?? typedTerm ?? firstWord(preview.cards[0]?.title)
  const own =
    ref.key === 'search' && page && term
      ? `${page}${page.includes('?') ? '&' : '?'}q=${encodeURIComponent(term)}`
      : page
  const path = visited ?? own
  // Every theme, imported or our own, has the real store page as its canvas (batch F).
  const framed = visited !== null || OWN_PAGE.has(ref.key)
  const { pickHandle } = preview

  /** The canvas landed on `page`: follow its template and resource. */
  const handleNavigate = useCallback(
    (page: string) => {
      setVisited(page)
      const route = routeForPath(page)
      if (!route) return
      const kind = RESOURCE[route.template]
      if (kind && route.handle) pickHandle(kind, route.handle, route.blog)
      onTemplate({ key: route.template, suffix: route.suffix })
    },
    [pickHandle, onTemplate],
  )

  // The address bar follows the editor, so a reload or a shared link opens the same page.
  useEffect(() => {
    const url = new URL(window.location.href)
    const params = url.searchParams
    params.set('template', ref.key)
    if (ref.suffix) params.set('suffix', ref.suffix)
    else params.delete('suffix')
    if (preview.selected && preview.kind) params.set('resource', preview.selected.id)
    else params.delete('resource')
    if (framed && path) params.set('previewPath', path)
    else params.delete('previewPath')
    if (url.href !== window.location.href)
      window.history.replaceState(window.history.state, '', url)
  }, [ref.key, ref.suffix, preview.selected, preview.kind, framed, path])

  return {
    scriptsFrame: framed ? { origin, token, path, onNavigate: handleNavigate } : null,
    /** A template picked by hand: the canvas goes to that template's own page. */
    reset: () => setVisited(null),
    /** The words the search page is previewed with; null on every other page. */
    term: ref.key === 'search' ? term : null,
    pickTerm: (next: string) => {
      setVisited(null)
      setTerm(next)
    },
    /** A product, collection, page or post picked by hand: the canvas opens it. */
    pickResource: (option: ResourceOption) => {
      setVisited(null)
      preview.setSelected(option)
    },
  }
}
