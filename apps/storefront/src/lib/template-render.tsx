import 'server-only'
import { Reveal, sectionExperimentGate } from '@commerce/blocks'
import { withImportedDefaults } from '@commerce/blocks/imported-defaults'
import { createBlocksConfig, type PageData, type SectionMetadata } from '@commerce/blocks/puck'
import { renderBlock } from '@commerce/blocks/slots'
import {
  applyBindings,
  applyLoops,
  boundLoops,
  boundPaths,
  defaultTemplate,
  getTheme,
  isSectionHidden,
  loadLoopValues,
  loadSourceValues,
  loadTemplate,
  mainThemeId,
  recentVisibleArticles,
  type TemplateKey,
  toCardArticle,
  versionTemplate,
} from '@commerce/core'
import { preorderBlocks } from '@commerce/core/preorder-block'
import { appBlockSourcesForStore } from '@commerce/core/registries'
import type { StoreTx } from '@commerce/db'
import { type Assignments, variantMatches } from '@commerce/plugin-growthbook/assign'
import { reviewsState, storeWidgetReviews } from '@commerce/plugin-reviews/server'
import type { ComponentConfig } from '@puckeditor/core'
import { resolveAllData } from '@puckeditor/core'
import { cookies, headers } from 'next/headers'
import { Fragment, type ReactNode, Suspense } from 'react'
import ExperimentBeacon from '@/components/analytics/experiment-beacon'
import NotifyMeForm from '@/components/product/notify-me-form'
import RecentlyViewed from '@/components/product/recently-viewed'
import DeferredLiquid from '@/components/theme/deferred-liquid'
import DesignSectionSlot from '@/components/theme/design-section-slot'
import LiquidHtml from '@/components/theme/liquid-html'
import { withCardPictures } from '@/lib/browse-card-pictures'
import { accessoriesFor } from './accessories'
import { backInStockContext } from './back-in-stock-context'
import { CARD_PICTURES, getProductByHandle, listCardProducts } from './catalog'
import { chromeLoaders } from './chrome-loaders'
import { collectionCards, listCollections } from './collections'
import { requestExperiments } from './experiments'
import { loadLaterBlocksAction } from './later-blocks-actions'
import { LATER_TEMPLATES } from './later-blocks-find'
import { digest } from './liquid-cache'
import { importedTheme } from './liquid-context'
import { liquidSplit, STREAM_GRACE_MS, settlesWithin } from './liquid-split'
import { mainProductStylesheetUrls, renderLiquidSections } from './liquid-theme'
import { attachImageMedia } from './media-lookup'
import { subscribeAction } from './newsletter-actions'
import { collectionProductCount } from './product-count'
import { parseRecentlyViewed, RECENTLY_VIEWED_COOKIE } from './recently-viewed'
import { closestCards, relatedCards } from './related-cards'
import { abThemeId } from './rollout-ab'
import { needsSectionStyles, sectionStylesHref } from './section-styles'
import { sendOnce } from './send-once'
import { storeRead } from './store-cache'
import { inStore } from './store-context'
import { layoutData } from './store-layout'
import { readPreview } from './storefront-gate'
import { darkLogoUrl } from './theme-logo'

type TemplateOptions = {
  /** The resource's assigned alternate (`product.template_suffix`); blank for the default. */
  suffix?: string | null | undefined
  /** `?view=` from the Customize preview, which wins over `suffix` while previewing. */
  view?: string | undefined
  /** Renderers for the dynamic sections this route can fill (its main section, header, ...). */
  renderers?: SectionMetadata['renderers']
  /** Data and bound actions app blocks need beyond their own settings (a product, a subscribe action). */
  appBlockContext?: SectionMetadata['appBlockContext']
  /** The product being viewed, for the product page sections (tabs, specs, size guide...). */
  product?: SectionMetadata['product']
  /** Actions bound to `product` (the sticky add-to-cart bar's add to cart). */
  productActions?: SectionMetadata['productActions']
  /** The product page's payment, offers and fields, for the Blocks theme's product blocks. */
  productPage?: SectionMetadata['productPage']
  /** A collection or search listing, for the Blocks theme's collection and search blocks. */
  browseView?: SectionMetadata['browseView']
  /** The open blog post, for the Blocks theme's blog post blocks. */
  articleView?: SectionMetadata['articleView']
  /** The open content page, and the open blog, for the kit's page and blog blocks. */
  pageView?: SectionMetadata['pageView']
  blogView?: SectionMetadata['blogView']
  /**
   * The cart for the Blocks theme's cart page blocks, loaded only when the template draws the
   * Blocks Cart page (the older cart section loads its own). `discountField` is the route's own
   * code field for that cart.
   */
  loadCartView?:
    | (() => Promise<{
        view: NonNullable<SectionMetadata['cartView']>
        discountField?: ReactNode
      }>)
    | undefined
  cartActions?: SectionMetadata['cartActions']
  /** The page's own product or collection, for settings connected to its dynamic sources. */
  sources?: { productId?: string | undefined; collectionId?: string | undefined }
  /** Told which section types this request draws (hidden ones left out), before they render. */
  onSections?: ((types: ReadonlySet<string>) => void) | undefined
  /** Imported sections' markup rides in the RSC payload, for a render the browser draws (`LiquidHtml`). */
  inlineLiquid?: boolean | undefined
}

/** Whether this request is a verified theme preview (Customize, or the Preview button). */
export async function isThemePreview(storeId: string): Promise<boolean> {
  return readPreview(storeId, (await headers()).get('x-theme-preview')) !== null
}

/**
 * The theme this visitor sees live, cached per store version: the live theme, or an A/B
 * rollout's Treatment theme for a visitor in that arm (`rollout-ab.ts`).
 */
export async function liveThemeId(storeId: string): Promise<string | null> {
  return (await abThemeId(storeId)) ?? storeRead(storeId, 'main-theme', (tx) => mainThemeId(tx))
}

/** Which theme this request renders, and whether it is the Customize preview. */
async function requestTheme(storeId: string) {
  const all = await headers()
  const preview = readPreview(storeId, all.get('x-theme-preview'))
  return {
    themeId: preview?.themeId ?? (await liveThemeId(storeId)),
    preview: Boolean(preview),
    /** A version from the theme's history to show instead (preview only, set by the proxy). */
    version: preview ? all.get('x-theme-version') : null,
  }
}

/** Whether this request renders an imported Shopify theme (the live one, or the previewed one). */
export async function rendersImportedTheme(storeId: string): Promise<boolean> {
  const { themeId } = await requestTheme(storeId)
  return themeId ? (await importedTheme(storeId, themeId)) !== null : false
}

/**
 * Store reads for one template render: cached per store version, except in a theme preview,
 * which shows drafts and must read everything as it is now.
 */
export function readerFor(storeId: string, preview: boolean) {
  return <T,>(key: string, read: (tx: StoreTx) => Promise<T>): Promise<T> =>
    preview ? inStore(storeId, read) : storeRead(storeId, key, read)
}

export async function blocksConfig(storeId: string, read: ReturnType<typeof readerFor>) {
  // Plugin manifests hold React components: charge the budget a nominal size, never walk them.
  const { allSources, enabledIds } = await storeRead(
    storeId,
    'app-block-sources',
    (tx) => appBlockSourcesForStore(tx, storeId),
    { size: 4096 },
  )
  // The core plugin's manifest leaves its block unattached (see core-plugin.ts) so
  // @commerce/blocks stays out of every other consumer's compile graph; the storefront
  // route is where a real React tree is already in play, so it fills the gap here.
  const sources = allSources.map((s) => (s.id === 'core' ? { ...s, blocks: preorderBlocks } : s))
  return createBlocksConfig(
    ({ productType, collectionHandle, limit, pictures, relatedTo, inStock }) => {
      // The usual two pictures keep the key (and the cached cards) every other grid uses.
      const more = pictures && pictures > CARD_PICTURES ? `|${pictures}p` : ''
      if (relatedTo && inStock)
        return read(`closest-cards|${relatedTo}|${limit}${more}`, (tx) =>
          closestCards(tx, storeId, relatedTo, limit, pictures),
        )
      if (relatedTo)
        return read(`related-cards|${relatedTo}|${limit}${more}`, (tx) =>
          relatedCards(tx, relatedTo, limit, pictures),
        )
      return collectionHandle
        ? read(`collection-cards|${collectionHandle}|${limit}${more}`, (tx) =>
            collectionCards(tx, collectionHandle, limit, pictures),
          )
        : read(`card-products|${limit}|${productType ?? ''}${more}`, (tx) =>
            listCardProducts(tx, limit, productType, undefined, pictures),
          )
    },
    {
      loadArticles: (query) =>
        read(`articles|${digest(query)}`, async (tx) =>
          (await recentVisibleArticles(tx, query)).map(toCardArticle),
        ),
      // A Blocks Product grid of the shopper's recently viewed products (the product page cookie).
      loadRecentlyViewed: async (limit) => {
        const handles = parseRecentlyViewed(
          (await cookies()).get(RECENTLY_VIEWED_COOKIE)?.value,
        ).slice(0, limit)
        return handles.length
          ? read(`card-products|${limit}||${handles.join(',')}`, (tx) =>
              listCardProducts(tx, limit, undefined, handles),
            )
          : []
      },
      // The Blocks theme's Collection card with none chosen: the store's Nth collection.
      loadCollectionList: () => read('collections', (tx) => listCollections(tx)),
      loadCollections: async (handles) => {
        const all = await read('collections', (tx) => listCollections(tx))
        return handles.flatMap((h) => all.filter((c) => c.handle === h))
      },
      loadProduct: (handle, pictures) =>
        read(
          pictures ? `card-product|${pictures}p|${handle}` : `card-product|${handle}`,
          async (tx) => (await listCardProducts(tx, 1, undefined, [handle], pictures))[0] ?? null,
        ),
      ...chromeLoaders(storeId),
      // The Blocks theme's Logo and Copyright: the store's name and the rendered theme's logo.
      loadBrand: async () => {
        const [{ current }, { themeId }] = await Promise.all([
          layoutData(storeId),
          requestTheme(storeId),
        ])
        const logos = themeId
          ? await read(`theme-logos|${themeId}`, async (tx) => {
              const settings = (await getTheme(tx, themeId))?.settings
              return {
                logoUrl: settings?.brand.logo?.url ?? null,
                logoDarkUrl: (settings && darkLogoUrl(settings)) ?? null,
              }
            })
          : { logoUrl: null }
        return { name: current?.name ?? '', ...logos }
      },
      // The Reviews app's sections: published reviews only, null without the app.
      loadReviews: (query) =>
        read(`widget-reviews|${digest(query)}`, async (tx) => {
          const state = await reviewsState(tx, storeId)
          return state.installed ? storeWidgetReviews(tx, state.settings, query) : null
        }),
      // The Blocks kit's Product: a chosen product sold on any page, as its own page reads it.
      loadProductDetail: (handle) =>
        read(`product-detail|${handle}`, async (tx) => {
          const product = await getProductByHandle(tx, handle)
          if (!product) return null
          const { installed, ...notify } = await backInStockContext(tx, storeId, product.id)
          return { product, notify: installed ? notify : null }
        }),
      // The Blocks kit's Accessories: what to tick along with the page's product.
      loadAccessories: (query) =>
        read(`accessories|${digest(query)}`, (tx) => accessoriesFor(tx, query)),
      // The Blocks kit's Product count: the collection page's own numbers.
      loadProductCount: (handle, counts) =>
        read(`product-count|${counts}|${handle}`, (tx) =>
          collectionProductCount(tx, handle, counts),
        ),
    },
    sources,
    enabledIds,
  )
}

/**
 * The top-level sections this shopper sees of an A/B test (a section's "A/B test" setting, the
 * GrowthBook app), and the experiments those sections belong to, for the "experiment viewed"
 * beacon. Sections for another variant are left out before anything renders or loads.
 */
function experimentSections<T extends { props: Record<string, unknown> }>(
  content: T[],
  assignments: Assignments,
): { content: T[]; seen: string[] } {
  const seen = new Set<string>()
  const shown = content.filter((section) => {
    const gate = sectionExperimentGate(section.props)
    if (!gate) return true
    if (Object.hasOwn(assignments, gate.key)) seen.add(gate.key)
    return variantMatches(gate, assignments)
  })
  return { content: shown, seen: [...seen] }
}

/**
 * A template's sections as this request shows them, before anything is drawn: the live (or
 * previewed) theme's saved sections, hidden ones and other A/B variants left out, lists and
 * connected settings filled from store data. `renderTemplate` draws them with React; the plain
 * HTML path (`lib/plain-html`) places an imported theme's rendered Liquid directly.
 */
export async function templateSections(
  storeId: string,
  key: TemplateKey,
  options: Pick<TemplateOptions, 'suffix' | 'view' | 'sources'> = {},
) {
  const { themeId, preview, version } = await requestTheme(storeId)
  const read = readerFor(storeId, preview)
  const suffix = (preview && options.view) || options.suffix || ''
  const versioned =
    themeId && version
      ? await inStore(storeId, (tx) =>
          versionTemplate(tx, { themeId, batchId: version, template: key, suffix }),
        )
      : null
  const data =
    versioned ??
    (themeId
      ? (
          await read(`template|${themeId}|${key}|${suffix}`, (tx) =>
            loadTemplate(tx, themeId, key, suffix, { withDraft: preview }),
          )
        ).data
      : defaultTemplate(key))
  // A theme preview shows every variant's sections, so the merchant can edit them all.
  const experiments = preview ? null : await requestExperiments(storeId)
  const tested = experiments
    ? experimentSections(
        data.content.filter((s) => !isSectionHidden(s)),
        experiments.assignments,
      )
    : { content: data.content.filter((s) => !isSectionHidden(s)), seen: [] }
  const visibleSections = { ...data, content: tested.content }
  // Lists bound to store data (FAQ items from a content type, a collection's products) fill
  // their rows now, capped and under this store's RLS; an empty list shows the typed-in rows.
  const loops = boundLoops(visibleSections)
  const shown = loops.length
    ? applyLoops(
        visibleSections,
        await read(`loops|${digest(loops)}`, (tx) =>
          loadLoopValues(tx, loops, {
            collectionProducts: (handle, limit) => collectionCards(tx, handle, limit),
          }),
        ),
      )
    : visibleSections
  // Connected settings read their source now, under this store's RLS; an empty source renders
  // what the merchant typed in.
  const paths = boundPaths(shown)
  const sources = { storeId, ...options.sources }
  const bound = paths.length
    ? applyBindings(
        shown,
        await read(`sources|${digest([paths, options.sources ?? {}])}`, (tx) =>
          loadSourceValues(tx, paths, sources),
        ),
      )
    : shown
  return { themeId, preview, read, bound, seen: tested.seen }
}

/**
 * Renders a theme template (or the header or footer group) for this request: the
 * live theme's saved sections, or in the Customize preview the previewed theme
 * with its unsaved drafts. Hidden sections are skipped. Opens its own short transactions, and
 * only for what the store cache does not already hold: call it outside `inStore`.
 */
export async function renderTemplate(
  storeId: string,
  key: TemplateKey,
  options: TemplateOptions = {},
) {
  const { themeId, preview, read, bound, seen } = await templateSections(storeId, key, options)
  const tested = { seen }
  // Section images are saved as bare URLs; one lookup gives <Picture> their AVIF/WebP
  // variants and ThumbHash, so a banner never ships the full-size original.
  const [visible, config, split] = await Promise.all([
    attachImageMedia(storeId, bound, preview),
    blocksConfig(storeId, read),
    liquidSplit(key, preview),
  ])
  // An imported Shopify theme: its sections come from the render cache or the Liquid engine
  // now; the LiquidSection renderer below only places the HTML. Past the split, the rest are
  // rendered after the first ones and stream in (`DeferredLiquid`).
  const liquidHtml = themeId
    ? await renderLiquidSections(storeId, themeId, key, visible.content, {
        ...split,
        end: split.streamFrom,
      })
    : null
  const laterHtml =
    themeId && liquidHtml && visible.content.length > split.streamFrom
      ? renderLiquidSections(storeId, themeId, key, visible.content, {
          ...split,
          start: split.streamFrom,
        })
      : null
  // Awaited by the streamed sections; never an unhandled rejection if none of them renders.
  laterHtml?.catch(() => undefined)
  // Sections the render cache already holds come back at once: streaming them would gain
  // nothing, so they are drawn in place. Only a slow render (a cache miss) streams.
  const inPlace = laterHtml !== null && (await settlesWithin(laterHtml, STREAM_GRACE_MS))
  if (inPlace) for (const [id, html] of (await laterHtml) ?? []) liquidHtml?.set(id, html)
  const streamed = inPlace ? null : laterHtml
  // Customize's canvas: blocks may show editor-only hints (a Menu block with no menu).
  const designMode = preview && (await headers()).get('x-theme-design-mode') === '1'
  // Blocks of these pages need nothing from the route, so a tab or slide can be drawn later on its
  // own (`later-blocks.tsx`). In the canvas everything is in the page, to be clicked.
  const suffix = (preview && options.view) || options.suffix || ''
  const loadLater =
    !designMode && LATER_TEMPLATES.has(key)
      ? loadLaterBlocksAction.bind(null, key, suffix)
      : undefined
  const cart =
    options.loadCartView && visible.content.some((s) => s.type === 'BlocksMainCart')
      ? await options.loadCartView()
      : undefined
  const metadata: SectionMetadata = {
    renderers: {
      // Any template can show the shopper's history; routes add their own sections.
      RecentlyViewed: (settings) => (
        <RecentlyViewed
          storeId={storeId}
          heading={typeof settings.heading === 'string' ? settings.heading : ''}
          limit={typeof settings.limit === 'number' ? settings.limit : 4}
        />
      ),
      LiquidSection: (settings) => {
        const id = String(settings.id)
        const section = liquidHtml?.get(id)
        if (section) return <LiquidHtml {...section} inline={options.inlineLiquid} />
        return streamed ? (
          <DeferredLiquid sections={streamed} id={id} inline={options.inlineLiquid} />
        ) : null
      },
      ...options.renderers,
    },
    appBlockContext: options.appBlockContext,
    product: options.product,
    productActions: options.productActions,
    productPage: options.productPage,
    browseView: await withCardPictures(storeId, options.browseView, visible.content),
    articleView: options.articleView,
    pageView: options.pageView,
    blogView: options.blogView,
    cartView: cart?.view,
    cartActions: cart?.discountField
      ? { ...options.cartActions, discountField: cart.discountField }
      : options.cartActions,
    newsletterAction: subscribeAction,
    NotifyMe: NotifyMeForm,
    loadLater,
    designMode,
  }
  // An imported theme (`liquidHtml` is null only for our own): our sections read the imported
  // defaults where nothing is saved, so a theme imported before #1049 keeps our product-page
  // extras off, as a fresh import writes them.
  const page = liquidHtml
    ? { ...visible, content: visible.content.map((s) => withImportedDefaults(s)) }
    : visible
  const resolved = await resolveAllData(page as unknown as PageData, config, metadata)
  // Imported sections also report their theme type (`LiquidSection:cookie-banner`).
  options.onSections?.(
    new Set(
      resolved.content.flatMap((item) =>
        item.type === 'LiquidSection'
          ? [String(item.type), `LiquidSection:${String(item.props.sectionType)}`]
          : [String(item.type)],
      ),
    ),
  )
  const components = config.components as unknown as Record<string, ComponentConfig | undefined>
  const puck = { metadata, isEditing: false, renderDropZone: () => null, dragRef: null }
  // Sections below the first rise in on scroll. Not the header and footer groups, and
  // not in a theme preview, where the merchant is looking at sections, not arriving.
  const reveals = !preview && liquidHtml === null && key !== 'header' && key !== 'footer'
  // The first section of a page is where the LCP image usually is: hero-type blocks
  // load theirs eagerly at high priority when told so, everything else stays lazy.
  const group = key === 'header' || key === 'footer'

  const blocks = resolved.content.map((item, index) => {
    // Slots (Group, Columns, Tabs … and anything nested in them) are drawn here on
    // the server too: renderBlock fills each slot prop with its children. The first
    // top-level section is flagged above the fold so its image loads with priority.
    const aboveFold = index === 0 && !group ? { _aboveFold: true } : {}
    return renderBlock({ ...item, props: { ...item.props, ...aboveFold } }, components, puck)
  })
  // Fixed markup goes out once, as HTML, not a second time as page data (`send-once.tsx`): on the
  // home page, and in the header and footer of an imported theme. Not our own theme's header and
  // footer: a not-found page is drawn from the page data, and only an imported theme's reloads
  // itself for what is missing there. Nor the canvas, which redraws single sections, nor a page
  // the browser draws itself.
  const once = key === 'home' || (group && liquidHtml !== null)
  const ready = once && !designMode && !options.inlineLiquid ? await sendOnce(blocks) : blocks

  const sections = resolved.content.map((item, index) => {
    const section = ready[index]
    if (!section) return null
    // Our product section stands in for the theme's. Inside `.shopify-section` our own look
    // (every `:not(:where(.shopify-section *))` rule) drops away and the theme's shows.
    const inTheme =
      liquidHtml && item.type === 'MainProduct' ? (
        <div className="shopify-section">{section}</div>
      ) : null
    if (inTheme && !metadata.designMode) return <Fragment key={item.props.id}>{inTheme}</Fragment>
    // A theme preview of our own theme (Customize's canvas among them): a box-less wrapper the
    // editor's marks find the section by (`liquid-design-overlay.ts`, the same id scheme as an
    // imported theme's sections). Every preview, not only the design-mode frame: the frame's own
    // refetch (`router.refresh()`) is not a frame load, and the proxy cannot tell it apart.
    // The slot also takes the section the editor redraws on its own after a settings edit
    // (`editor-section-render.tsx`), so the canvas never fetches the whole page for it.
    // On an imported theme only our own sections, and only in the editor's canvas: the theme's
    // sections bring their own wrapper, and its plain preview keeps the store's exact markup.
    const ownSlot = liquidHtml ? metadata.designMode && item.type !== 'LiquidSection' : preview
    if (ownSlot) {
      return (
        <DesignSectionSlot key={item.props.id} id={item.props.id}>
          {inTheme ?? section}
        </DesignSectionSlot>
      )
    }
    return (
      <Fragment key={item.props.id}>
        {reveals && index > 0 ? <Reveal>{section}</Reveal> : section}
      </Fragment>
    )
  })
  // Past the split, one boundary: its sections arrive later in the same response.
  const streamFrom = streamed ? split.streamFrom : sections.length
  const themeSheets =
    themeId && liquidHtml && key.split('.')[0] === 'product'
      ? await mainProductStylesheetUrls(storeId, themeId)
      : []

  // Our own themes link the section styles in the layout; an imported theme's page only when it
  // shows one of our sections that needs them (`lib/section-styles.ts`).
  const sectionStyles =
    liquidHtml !== null && needsSectionStyles(resolved.content.map((item) => String(item.type)))

  return (
    <>
      {sectionStyles ? (
        <link rel="stylesheet" href={sectionStylesHref()} precedence="sections" />
      ) : null}
      {themeSheets.map((href) => (
        <link key={href} rel="stylesheet" href={href} />
      ))}
      {tested.seen.length ? <ExperimentBeacon seen={tested.seen} /> : null}
      {sections.slice(0, streamFrom)}
      {streamFrom < sections.length ? (
        <Suspense fallback={null}>{sections.slice(streamFrom)}</Suspense>
      ) : null}
    </>
  )
}
