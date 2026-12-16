import 'server-only'
import type { PageData, SectionMetadata } from '@commerce/blocks/puck'
import { renderBlock } from '@commerce/blocks/slots'
import type { TemplateKey } from '@commerce/core'
import type { ComponentConfig } from '@puckeditor/core'
import { resolveAllData } from '@puckeditor/core'
import type { ReactNode } from 'react'
import NotifyMeForm from '@/components/product/notify-me-form'
import { findBlocks } from './later-blocks-find'
import { attachImageMedia } from './media-lookup'
import { subscribeAction } from './newsletter-actions'
import { blocksConfig, templateSections } from './template-render'

/**
 * SOURCE OF TRUTH KEYWORDS: later pieces, tabs and slides loaded on demand
 * WHAT:  Blocks from inside a page, drawn on their own as `renderTemplate` draws them in place: a
 *        Tabs group's other tabs, a Carousel's other slides (`@commerce/blocks`
 *        `blocks-kit/later.ts`). Same theme (live or previewed), market and store cache as the page.
 *        Only blocks a shopper can see: nothing under a hidden section or block is found.
 * WHERE: `later-blocks-actions.ts`, which the page's groups call.
 */
export async function renderLaterBlocks(
  storeId: string,
  key: TemplateKey,
  suffix: string,
  ids: readonly string[],
): Promise<Record<string, ReactNode>> {
  const { preview, read, bound } = await templateSections(storeId, key, { suffix, view: suffix })
  const content = findBlocks(bound.content, new Set(ids))
  if (content.length === 0) return {}
  const [data, config] = await Promise.all([
    attachImageMedia(storeId, { ...bound, content }, preview),
    blocksConfig(storeId, read),
  ])
  const metadata: SectionMetadata = {
    newsletterAction: subscribeAction,
    NotifyMe: NotifyMeForm,
    designMode: false,
  }
  const resolved = await resolveAllData(data as unknown as PageData, config, metadata)
  const components = config.components as unknown as Record<string, ComponentConfig | undefined>
  const puck = { metadata, isEditing: false, renderDropZone: () => null, dragRef: null }
  return Object.fromEntries(
    resolved.content.map((item) => [item.props.id, renderBlock(item, components, puck)]),
  )
}
