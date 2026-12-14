import 'server-only'
import type { PageData, SectionMetadata } from '@commerce/blocks/puck'
import { probeBlock, renderBlock } from '@commerce/blocks/slots'
import {
  applyLoops,
  boundLoops,
  boundPaths,
  isSectionHidden,
  loadLoopValues,
  type TemplateSection,
} from '@commerce/core'
import type { ComponentConfig } from '@puckeditor/core'
import { resolveAllData } from '@puckeditor/core'
import type { ReactNode } from 'react'
import RecentlyViewed from '@/components/product/recently-viewed'
import { collectionCards } from './collections'
import { editorSectionMetadata } from './editor-section-metadata'
import { digest } from './liquid-cache'
import { attachImageMedia } from './media-lookup'
import { subscribeAction } from './newsletter-actions'
import { blocksConfig, readerFor } from './template-render'

/** Section data the editor sends: one top-level block, at most this many characters of JSON. */
const MAX_SECTION_JSON = 400_000

/** A top-level section as the editor stores it, checked before anything reads it. */
export function asEditorSection(value: unknown): TemplateSection | null {
  if (typeof value !== 'object' || value === null) return null
  const { type, props } = value as { type?: unknown; props?: unknown }
  if (typeof type !== 'string' || typeof props !== 'object' || props === null) return null
  if (typeof (props as { id?: unknown }).id !== 'string') return null
  if (JSON.stringify(value).length > MAX_SECTION_JSON) return null
  return value as TemplateSection
}

/**
 * One of our own theme's sections drawn on its own, as `renderTemplate` draws it inside the page,
 * for Customize's canvas after a settings edit (`theme-design:section`): the editor's unsaved block
 * with its lists filled from store data and its pictures' variants, through the same blocks config.
 * Returns `undefined` when the section needs the page around it, so the canvas fetches the whole
 * page instead: a setting connected to the page's own product or collection, or a section the
 * route draws (the main product, header menus …: anything asking for a route's renderer or the
 * product on a product page), or when it cannot be drawn. A hidden section draws nothing (`null`).
 */
export async function renderEditorSection(
  storeId: string,
  template: string,
  section: TemplateSection,
): Promise<ReactNode | undefined> {
  if (isSectionHidden(section)) return null
  const read = readerFor(storeId, true)
  const data = { root: { props: {} }, content: [section] }
  // Connected settings may read the page's own product or collection, which only the page knows.
  if (boundPaths(data).length > 0) return undefined
  const loops = boundLoops(data)
  const shown = loops.length
    ? applyLoops(
        data,
        await read(`loops|${digest(loops)}`, (tx) =>
          loadLoopValues(tx, loops, {
            collectionProducts: (handle, limit) => collectionCards(tx, handle, limit),
          }),
        ),
      )
    : data
  const [visible, config] = await Promise.all([
    attachImageMedia(storeId, shown, true),
    blocksConfig(storeId, read),
  ])
  let needsPage = false
  const own: NonNullable<SectionMetadata['renderers']> = {
    RecentlyViewed: (settings) => (
      <RecentlyViewed
        storeId={storeId}
        heading={typeof settings.heading === 'string' ? settings.heading : ''}
        limit={typeof settings.limit === 'number' ? settings.limit : 4}
      />
    ),
  }
  // Any other renderer belongs to the route (its main section, the header's and footer's menus …).
  const renderers = new Proxy(own, {
    get(target, name, receiver) {
      if (typeof name === 'string' && !Object.hasOwn(target, name)) needsPage = true
      return Reflect.get(target, name, receiver)
    },
  })
  const productPage = template.split('.')[0] === 'product'
  const routeOnly = () => {
    if (productPage) needsPage = true
    return undefined
  }
  // A listing (collection, search) only the route loads: the whole page is fetched.
  const pageOnly = () => {
    needsPage = true
    return undefined
  }
  const metadata = editorSectionMetadata(renderers, subscribeAction, routeOnly, pageOnly)
  const resolved = await resolveAllData(visible as unknown as PageData, config, metadata)
  const item = resolved.content[0]
  if (!item) return undefined
  const components = config.components as unknown as Record<string, ComponentConfig | undefined>
  const puck = { metadata, isEditing: false, renderDropZone: () => null, dragRef: null }
  // React draws the node later, while the answer is sent, so a route renderer (the footer's
  // menus …) read only then would come too late and the section would go out empty. Each block's
  // render runs once here first, so `needsPage` knows before the answer is chosen.
  if (!probeBlock(item, components, puck) || needsPage) return undefined
  return renderBlock(item, components, puck)
}
