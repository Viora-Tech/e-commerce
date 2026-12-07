'use client'

import type { NotifyMeWidget } from '@commerce/blocks'
import type { CardProduct } from '@commerce/blocks/puck'
import { useMemo } from 'react'
import type { CustomizeDoc } from './customize-doc'
import { withLiquidCanvas } from './customize-liquid-metadata'
import { type PreviewContext, type PreviewResource, previewMetadata } from './customize-preview'
import type { LiquidEditorInfo, useLiquidTheme } from './use-liquid-theme'

type Preview = {
  context: PreviewContext | null
  cards: CardProduct[]
  resource: PreviewResource
  notifyMe: NotifyMeWidget | null
}

type Liquid = {
  info: LiquidEditorInfo | null | undefined
  fields: ReturnType<typeof useLiquidTheme>['fields']
}

/**
 * Customize's Puck metadata (how the drawn canvas renders store data and imported sections),
 * rebuilt only when what it draws from changed: Puck re-reads it on every edit, and a new
 * object each render redrew every section.
 */
export function useCustomizeMetadata(
  preview: Preview,
  brand: { logo?: { url: string } | null | undefined; logoWidth: number },
  themeId: string,
  liquid: Liquid,
  loaded: { doc: CustomizeDoc } | null,
) {
  const { context, cards, resource, notifyMe } = preview
  const { info, fields } = liquid
  const doc = loaded?.doc ?? null
  const logoUrl = brand.logo?.url ?? null
  const logoWidth = brand.logoWidth
  return useMemo(
    () =>
      withLiquidCanvas(
        previewMetadata({
          context,
          cards,
          resource,
          notifyMe,
          logo: logoUrl ? { url: logoUrl, width: logoWidth } : null,
        }),
        { themeId, info, fields, doc },
      ),
    [context, cards, resource, notifyMe, logoUrl, logoWidth, themeId, info, fields, doc],
  )
}
