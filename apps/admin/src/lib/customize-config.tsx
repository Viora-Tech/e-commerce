import {
  type AppBlockOwner,
  type CardProduct,
  createBlocksConfig,
  toMenuLinks,
} from '@commerce/blocks/puck'
import { onItsScreens } from '@commerce/blocks/slots'
import { applyBindings, isBinding } from '@commerce/core/dynamic-sources'
import { toNavLinks } from '@commerce/core/navigation'
import { GROUP_SECTIONS, SINGLE_SECTIONS } from '@commerce/core/theme'
import { LIQUID_SECTION } from '@commerce/core/theme-import'
import { type ComponentConfig, type Config, DropZone } from '@puckeditor/core'
import Image from '@tiptap/extension-image'
import type { ReactNode } from 'react'
import CanvasEmptyTemplate from '@/components/themes/customize/canvas-empty-template'
import DynamicSourceSection from '@/components/themes/customize/dynamic-source-section'
import FieldFormatMenu from '@/components/themes/customize/field-format-menu'
import InlineFormatMenu from '@/components/themes/customize/inline-format-menu'
import { api } from '@/lib/api-client'
import { loadStoreMenus } from '@/lib/customize-store-menus'
import { APP_BLOCK_SOURCES } from '../../../../commerce.blocks.config'

/**
 * Pictures in long-form copy (Rich text, Text): Puck's Tiptap has no image node, so without
 * this an image converted from old Lexical copy would vanish on the next edit. Inline, so it
 * sits in its paragraph the way `lexicalToHtml` writes it; data: URLs are refused.
 */
const RICHTEXT_EXTENSIONS = [Image.configure({ inline: true, allowBase64: false })]

type ListedProduct = Awaited<ReturnType<typeof api.products.list>>['items'][number]

const toCard = (p: ListedProduct): CardProduct => ({
  id: p.id,
  handle: p.handle,
  title: p.title,
  vendor: p.vendor,
  productType: p.productType,
  pricePaise: p.minPricePaise ?? 0,
  mrpPaise: null,
  available: p.available,
  images: p.imageUrl ? [{ url: p.imageUrl, alt: p.title }] : [],
})

let catalog: Promise<CardProduct[]> | null = null

/** Active products as cards, fetched once per editor session; every product block reads from it. */
export function catalogCards(): Promise<CardProduct[]> {
  catalog ??= api.products
    .list({ page: 1, perPage: 100, status: 'active' })
    .then((r) => r.items.map(toCard))
    .catch(() => {
      catalog = null
      return []
    })
  return catalog
}

async function collectionCards(handle: string, limit: number): Promise<CardProduct[]> {
  const collections = await api.collections.list()
  const found = collections.find((c) => c.handle === handle)
  if (!found) return []
  const rows = await api.collections.products({ collectionId: found.id, perPage: limit })
  const cards = await catalogCards()
  return rows.items.flatMap((r) => cards.filter((c) => c.handle === r.handle))
}

type Render = (props: Record<string, unknown>) => ReactNode

/**
 * A hidden section stays in the tree (Shopify's eye toggle) but draws nothing
 * in the preview, as on the storefront. A shown one draws with its connected
 * settings (dynamic sources) filled from the previewed product or collection.
 */
function withHiding(component: ComponentConfig): ComponentConfig {
  const render = component.render as unknown as Render
  const hidden: Render = (props) =>
    props._hidden === true
      ? null
      : onItsScreens(<DynamicSourceSection render={render} props={props} />, props._showOn)
  return {
    ...component,
    fields: withInlineMenu(component.fields) as ComponentConfig['fields'],
    render: hidden as unknown as ComponentConfig['render'],
    ...(component.resolveData ? { resolveData: withFallbacks(component.resolveData) } : {}),
  }
}

/**
 * Every richtext field, nested ones included, fits its text in the panel and gets our menus: the canvas one (B/I/U plus a link
 * control) and the right panel's, both in Hugeicons glyphs instead of Puck's built-in icons. Done here rather than in `@commerce/blocks` so the storefront never loads it.
 */
function withInlineMenu(fields: unknown): unknown {
  if (!fields || typeof fields !== 'object') return fields
  return Object.fromEntries(
    Object.entries(fields as Record<string, Record<string, unknown>>).map(([key, field]) => {
      if (!field || typeof field !== 'object') return [key, field]
      // `initialHeight: 'auto'`: Puck's panel editor otherwise sets an inline `height: 192px` on
      // its box, a tall empty field for one line; it now fits its text (customize-richtext-field
      // keeps it between two lines and a cap).
      if (field.type === 'richtext')
        return [
          key,
          {
            ...field,
            initialHeight: 'auto',
            renderInlineMenu: InlineFormatMenu,
            renderMenu: FieldFormatMenu,
          },
        ]
      if (field.type === 'array')
        return [key, { ...field, arrayFields: withInlineMenu(field.arrayFields) }]
      if (field.type === 'object')
        return [key, { ...field, objectFields: withInlineMenu(field.objectFields) }]
      return [key, field]
    }),
  )
}

type ResolveData = NonNullable<ComponentConfig['resolveData']>

/**
 * Blocks' `resolveData` (product rows, collection lists) reads plain settings, so
 * it gets the typed-in fallbacks instead of bindings. A connected setting it
 * hands back unchanged is restored, so resolving never disconnects anything.
 */
function withFallbacks(resolveData: ResolveData): ResolveData {
  return async (data, params) => {
    const props = data.props as Record<string, unknown>
    const plain = applyBindings(props)
    const out = await resolveData({ ...data, props: plain } as typeof data, params)
    const next = { ...(out.props ?? {}) } as Record<string, unknown>
    for (const [key, value] of Object.entries(props)) {
      const connected = isBinding(value) || JSON.stringify(value)?.includes('"$source"')
      if (connected && key in next && JSON.stringify(next[key]) === JSON.stringify(plain[key])) {
        next[key] = value
      }
    }
    return { ...out, props: next as typeof out.props }
  }
}

/**
 * The Puck config behind Customize. Blocks load their data through the admin API;
 * the root draws the header and footer groups as drop zones around the template.
 * `enabledAppIds` (from `api.apps.list()`) gates `categories.apps` and the Add
 * panel's owner grouping the same way the storefront gates them per store; see
 * `commerce.blocks.config.ts` for why the editor cannot import the real plugin
 * manifests directly. `themePacks` (the edited theme's `packs`) decides which theme-pack
 * sections the categories offer; every section stays registered so saved pages still render.
 */
export function createCustomizeConfig(
  enabledAppIds: ReadonlySet<string> = new Set(),
  themePacks: readonly string[] = [],
): Config & { appBlockOwners: Record<string, AppBlockOwner> } {
  const base = createBlocksConfig(
    async ({ productType, collectionHandle, limit }) => {
      if (collectionHandle) return collectionCards(collectionHandle, limit)
      const cards = await catalogCards()
      return (productType ? cards.filter((c) => c.productType === productType) : cards).slice(
        0,
        limit,
      )
    },
    {
      richtextExtensions: RICHTEXT_EXTENSIONS,
      loadArticles: (query) => api.blog.recent(query),
      // The Blocks theme's Collection card with none chosen: the store's Nth collection.
      loadCollectionList: async () =>
        (await api.collections.list()).map((c) => ({
          handle: c.handle,
          title: c.title,
          imageUrl: c.imageUrl,
          productCount: c.productCount,
        })),
      loadCollections: async (handles) => {
        const all = await api.collections.list()
        return handles.flatMap((h) =>
          all
            .filter((c) => c.handle === h)
            .map((c) => ({
              handle: c.handle,
              title: c.title,
              imageUrl: c.imageUrl,
              productCount: c.productCount,
            })),
        )
      },
      loadProduct: async (handle) =>
        (await catalogCards()).find((c) => c.handle === handle) ?? null,
      // A member who cannot read the online store sees the sections' empty hint, not an error.
      loadReviews: (query) =>
        api.reviews.widgets(query).catch(() => ({
          summary: { rating: 0, count: 0, stars: [0, 0, 0, 0, 0] },
          reviews: [],
        })),
      themePacks,
      // The Blocks theme's Menu block: a store menu's links, from the menus Customize loads once.
      loadMenu: async (handle) => {
        const menu = (await loadStoreMenus()).menus.find((m) => m.handle === handle)
        if (!menu) return null
        return { title: menu.title, links: toMenuLinks(toNavLinks(menu.items)) }
      },
    },
    APP_BLOCK_SOURCES,
    enabledAppIds,
  ) as unknown as Config & { appBlockOwners: Record<string, AppBlockOwner> }

  const components = Object.fromEntries(
    Object.entries(base.components).map(([type, component]) => {
      const wrapped = withHiding(component as ComponentConfig)
      return [
        type,
        SINGLE_SECTIONS.has(type)
          ? { ...wrapped, permissions: { delete: false, duplicate: false } }
          : wrapped,
      ]
    }),
  )

  // An imported theme's header and footer groups hold its own sections (`LiquidSection`): without
  // it here, dragging them on the canvas found no zone that would take them.
  return {
    ...base,
    components,
    root: {
      render: ({ children }: { children: ReactNode }) => (
        <>
          <DropZone zone="header" allow={[...GROUP_SECTIONS.header, LIQUID_SECTION]} />
          {children}
          <CanvasEmptyTemplate />
          <DropZone zone="footer" allow={[...GROUP_SECTIONS.footer, LIQUID_SECTION]} />
        </>
      ),
    },
  }
}
