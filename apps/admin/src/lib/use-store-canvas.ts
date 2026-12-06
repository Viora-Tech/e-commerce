'use client'

import type { TemplateKind } from '@commerce/core/theme'
import { useCallback, useEffect, useState } from 'react'
import type { ResourceKind, ResourceOption } from './customize-resource'
import { pathForRoute, routeForPath } from './storefront-route'

type Ref = { key: TemplateKind; suffix: string }

type StoreCanvasInput = {
  /** An imported theme: only those have the real store page as their canvas. */
  imported: boolean
  origin: string
  token: string
  ref: Ref
  /** The resource the picker has for the template's kind. */
  preview: {
    kind: ResourceKind | null
    selected: ResourceOption | null
    pickHandle: (kind: ResourceKind, handle: string) => void
    setSelected: (option: ResourceOption) => void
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
  'cart',
  'search',
  'not_found',
])

const RESOURCE: Partial<Record<TemplateKind, ResourceKind>> = {
  product: 'product',
  collection: 'collection',
  page: 'page',
}

/**
 * The page the store-page canvas shows and how the editor follows it (Shopify's way: the
 * preview is the live page). The template being edited picks the page — its product, collection
 * or page from the resource picker — unless a link followed in the canvas (Inspector off) took it
 * elsewhere: then the editor switches to that page's template and resource, and keeps the page
 * the canvas is on (a blog post, say, that no picker offers). Picking a template or resource by
 * hand goes back to the template's own page. The address bar carries the template, resource and
 * page (`previewPath`), so a reload opens the same page.
 */
export function useStoreCanvas({
  imported,
  origin,
  token,
  ref,
  preview,
  initialPath,
  onTemplate,
}: StoreCanvasInput) {
  const [visited, setVisited] = useState<string | null>(initialPath)
  const own = pathForRoute(
    ref.key,
    ref.suffix,
    RESOURCE[ref.key] && preview.kind === RESOURCE[ref.key]
      ? (preview.selected?.handle ?? null)
      : null,
  )
  const path = visited ?? own
  const framed = imported && (visited !== null || OWN_PAGE.has(ref.key))
  const { pickHandle } = preview

  /** The canvas landed on `page`: follow its template and resource. */
  const handleNavigate = useCallback(
    (page: string) => {
      setVisited(page)
      const route = routeForPath(page)
      if (!route) return
      const kind = RESOURCE[route.template]
      if (kind && route.handle) pickHandle(kind, route.handle)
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
    /** A product, collection or page picked by hand: the canvas opens it. */
    pickResource: (option: ResourceOption) => {
      setVisited(null)
      preview.setSelected(option)
    },
  }
}
