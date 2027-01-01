'use client'

import type { NotifyMeWidget } from '@commerce/blocks'
import type { CardProduct } from '@commerce/blocks/puck'
import type { TemplateKey } from '@commerce/core/theme'
import { notifyWidgetOf } from '@commerce/plugin-back-in-stock/settings-schema'
import { useCallback, useEffect, useRef, useState } from 'react'
import { api } from '@/lib/api-client'
import { catalogCards } from './customize-catalog'
import type { PreviewContext, PreviewResource } from './customize-preview'
import {
  findResource,
  firstResource,
  loadResource,
  type ResourceKind,
  type ResourceOption,
  resourceKindOf,
} from './customize-resource'

type Wanted = {
  kind: ResourceKind | null
  want: { id: string } | { handle: string; blog?: string | undefined }
}

/**
 * Everything the Customize preview draws dynamic sections from: the store's menus,
 * its products, and the product, collection or page chosen in the resource picker (or opened by
 * a link followed in the store-page canvas, `pickHandle`). The picker searches on the server
 * (`SelectResourceDialog`), so a catalogue of any size can be previewed.
 */
export function useCustomizePreview(template: TemplateKey, initialResource: string | null) {
  // Hooks
  const [context, setContext] = useState<PreviewContext | null>(null)
  const [cards, setCards] = useState<CardProduct[]>([])
  const [selected, setSelected] = useState<ResourceOption | null>(null)
  const [resource, setResource] = useState<PreviewResource>(null)
  const [notifyMe, setNotifyMe] = useState<NotifyMeWidget | null>(null)
  const kind = resourceKindOf(template)
  // The resource to pick once the template's kind is loaded (the URL's, or a page the canvas
  // opened on another template); null: the kind's first one.
  const wanted = useRef<Wanted | null>(
    initialResource ? { kind: null, want: { id: initialResource } } : null,
  )
  const resourceId = selected?.id ?? null

  useEffect(() => {
    api.themes.templates.previewContext().then(setContext, () => setContext(null))
    catalogCards().then(setCards)
    // The Back in stock campaign's button on sold-out products; nothing when the app is not
    // installed (the read fails) or its campaign is off.
    api.backInStock.settings.get().then(
      (s) => setNotifyMe(s.enabled ? notifyWidgetOf(s) : null),
      () => setNotifyMe(null),
    )
  }, [])

  useEffect(() => {
    setResource(null)
    setSelected(null)
    if (!kind) return
    let active = true
    const load = async () => {
      const w = wanted.current
      wanted.current = null
      const found =
        w && (w.kind === null || w.kind === kind)
          ? await findResource(kind, w.want).catch(() => null)
          : null
      const next = found ?? (await firstResource(kind))
      if (active) setSelected(next)
    }
    load().catch(() => undefined)
    return () => {
      active = false
    }
  }, [kind])

  useEffect(() => {
    if (!kind || !resourceId) return
    let active = true
    loadResource(kind, resourceId).then(
      (next) => active && setResource(next),
      () => active && setResource(null),
    )
    return () => {
      active = false
    }
  }, [kind, resourceId])

  /**
   * Previews the product, collection or page with this handle: now when the template already
   * has that kind, else once the template switch to it loads.
   */
  const pickHandle = useCallback(
    (to: ResourceKind, handle: string, blog?: string) => {
      if (to !== kind) {
        wanted.current = { kind: to, want: { handle, blog } }
        return
      }
      if (selected?.handle === handle && selected.blog === blog) return
      findResource(to, { handle, blog }).then(
        (found) => found && setSelected(found),
        () => undefined,
      )
    },
    [kind, selected?.handle, selected?.blog],
  )

  return {
    context,
    cards,
    kind,
    resourceId,
    selected,
    setSelected,
    pickHandle,
    resource,
    notifyMe,
  }
}
