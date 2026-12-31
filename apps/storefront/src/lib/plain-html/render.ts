import 'server-only'
import {
  liveThemeSettings,
  parseCustomerPrivacySettings,
  parseMarketSettings,
  parsePreferences,
  searchIndexable,
  type TemplateKey,
} from '@commerce/core'
import { CONSENT_COOKIE } from '@commerce/core/consent'
import { policyTypeOfHandle } from '@commerce/core/policies'
import { appEmbedSourcesForStore } from '@commerce/core/registries'
import { EMI_EMBED, embedOnFor, emiPlacement, resolveAppEmbeds } from '@commerce/core/theme'
import { APP_BLOCK_SLOT_ATTR } from '@commerce/core/theme-import'
import { market, page as pageTable, product as productTable, store } from '@commerce/db'
import { formatStoreMoney } from '@commerce/money'
import { parseRichText, richTextToPlainText } from '@commerce/richtext'
import { and, eq } from 'drizzle-orm'
import { cookies, headers } from 'next/headers'
import { appEmbedData } from '../app-embed-data'
import { CART_PREVIEW_COOKIE, liveCartDrawersCached } from '../cart-upsell-request'
import { chatwootChatFor } from '../chatwoot'
import { requestRegion, shimConsentOf, storedConsentOf } from '../consent-cookie'
import { NONCE_HEADER } from '../csp'
import { requestExperiments } from '../experiments'
import { homeIdentity } from '../home-identity'
import { inboxLauncherOf } from '../inbox-launcher'
import { liquidShim } from '../liquid-shim'
import { themeCardsFor } from '../liquid-cards'
import { liquidSplit } from '../liquid-split'
import {
  type LiquidSectionHtml,
  liquidLayoutFor,
  mainProductStylesheetUrls,
  renderLiquidSections,
  WHOLE_TEMPLATE,
} from '../liquid-theme'
import { liveThemeId } from '../live-theme-id'
import { MARKET_HEADERS, themeHtmlLang } from '../markets'
import { attachImageMedia } from '../media-lookup'
import { storePixels } from '../pixels/pixels'
import { abThemeId } from '../rollout-ab'
import { jsonLd, marketCanonical, metaDescription, requestOrigin, storeGraph } from '../seo'
import { storeShareImages } from '../share-image'
import { storeRead } from '../store-cache'
import { templateSections } from '../template-render'
import { bundleThemeStylesheets } from '../theme-css'
import { resolveThemeMode, THEME_COOKIE, themeViewport } from '../theme-mode'
import { umamiTrackerOf } from '../umami'
import { chatLauncherHtml, chatModuleSpec } from './chat-launcher'
import { LISTING_SILENT_EMBEDS, PLAIN_EMBEDS } from './embeds'
import { fallbackHomeHeading } from './home-heading'
import { islandScript } from './islands'
import { BREAKS_ISLAND, breaksHtml } from './main-product/breaks'
import { DELIVERY_ISLAND } from './main-product/delivery'
import { EMI_ISLAND, emiCardsHtml, emiDataScript, type PlainEmi } from './main-product/emi'
import {
  appBlockSlots,
  fillReviewsSlot,
  REVIEWS_ISLAND,
  reviewsWidgetHtml,
} from './main-product/reviews-widget'
import { mainProductHtml } from './main-product/html'
import { MAIN_PRODUCT_ISLAND } from './main-product/island'
import { loadMainProduct } from './main-product/load'
import { MAIN_PRODUCT_EMBEDS, productSeo } from './main-product/page'
import { policyMainHtml } from './policy-page'
import { type ReviewsTabData, reviewsTabHtml, reviewsTabProps } from './reviews-tab'
import { blogMainHtml } from './own/blog'
import {
  COLLECTION_ISLAND,
  collectionMainHtml,
  type PlainCollectionSettings,
} from './own/collection'
import { loadPlainCollection } from './own/collection-load'
import { articleMainHtml, loadPlainArticle } from './own/article'
import { ownCss } from './own/css'
import { imageBannerHtml } from './own/image-banner'
import { loadPlainBlog } from './own/load'
import { collectionsIndexHtml, notFoundMainHtml } from './own/pages'
import {
  type PlainKind,
  plainArticleHandles,
  plainBlogHandle,
  plainCollectionHandle,
  plainKind,
  plainPageHandle,
  plainPolicyType,
  plainProductHandle,
} from './route'
import { THEME_COMPAT_CSS } from './theme-compat'
import { ourFontsHref } from './theme-fonts'
import { noteNotFoundRequest } from '../broken-links'
import { listCollections } from '../collections'
import { collectionsContent } from '@/data/collections'
import { notFoundContent } from '@/data/search'

/**
 * An imported Shopify theme's page as one plain HTML document: the theme's `layout/theme.liquid`
 * around its rendered sections (the same render cache the React page reads, `liquid-theme.ts`),
 * our SEO head, and one small inline island script (`islands.ts`). No React, no RSC payload, no
 * Next.js client runtime, no global stylesheet (docs/design/storefront-plain-html.md).
 *
 * Returns a skip reason when the page cannot go out plain yet, and the route hands it back to the React
 * page (`forward.ts`): one of our own sections in its template or groups (our product, our
 * collection grid...), a widget only React draws (the Inbox chat, Chatwoot, the Pixels app,
 * app embeds, the market banner), an A/B test, or a page Next answers itself (a policy redirect,
 * a 404).
 */

type Attrs = Record<string, string>

const escapeHtml = (v: string) =>
  v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/** Theme layout attributes as written: inline handlers dropped, as the React page drops them. */
function attrs(list: Attrs): string {
  return Object.entries(list)
    .filter(([k]) => /^[a-zA-Z_:][-a-zA-Z0-9_:.]*$/.test(k) && !k.toLowerCase().startsWith('on'))
    .map(([k, v]) => (v === '' ? ` ${k}` : ` ${k}="${escapeHtml(v)}"`))
    .join('')
}

const meta = (name: string, content: string | undefined, key = 'name') =>
  content ? `<meta ${key}="${escapeHtml(name)}" content="${escapeHtml(content)}">` : ''

/** One section inside Shopify's wrapper, as `LiquidSlot` draws it on the React page. */
const placed = (s: LiquidSectionHtml) =>
  `<${s.tag} id="${escapeHtml(s.id)}" class="${escapeHtml(s.className)}">${s.html}</${s.tag}>`

/** What every plain page reads from the store row, cached per store version. */
function storeRow(storeId: string) {
  return storeRead(storeId, 'plain-store', async (tx) => {
    const [s] = await tx
      .select({ name: store.name, preferences: store.preferences, apps: store.apps })
      .from(store)
      .where(eq(store.id, storeId))
    return s ?? null
  })
}

/** How many markets shoppers can be in, as the store layout counts them (same cache entry). */
function liveMarketCount(storeId: string) {
  return storeRead(storeId, 'live-market-count', async (tx) => {
    const rows = await tx.select({ id: market.id }).from(market).where(eq(market.enabled, true))
    return rows.length
  })
}

/** The `/pages/<handle>` row, cached per store version. */
function pageRow(storeId: string, handle: string) {
  return storeRead(storeId, `plain-page|${handle}`, async (tx) => {
    const [found] = await tx
      .select({
        handle: pageTable.handle,
        title: pageTable.title,
        body: pageTable.body,
        seoTitle: pageTable.seoTitle,
        seoDescription: pageTable.seoDescription,
        templateSuffix: pageTable.templateSuffix,
        publishedAt: pageTable.publishedAt,
        updatedAt: pageTable.updatedAt,
      })
      .from(pageTable)
      .where(eq(pageTable.handle, handle))
    return found ?? null
  })
}

/** The `/products/<handle>` row's template suffix, cached per store version; null when none is live. */
function productRow(storeId: string, handle: string) {
  return storeRead(storeId, `plain-product-row|${handle}`, async (tx) => {
    const [found] = await tx
      .select({ templateSuffix: productTable.templateSuffix })
      .from(productTable)
      .where(and(eq(productTable.handle, handle), eq(productTable.status, 'active')))
    return found ?? null
  })
}

/**
 * A template's visible sections when every one is the theme's own; null when any is ours. A section
 * in an A/B test is already the shopper's variant (`templateSections`); the island reports it.
 */
async function liquidOnly(storeId: string, key: TemplateKey, suffix?: string | null) {
  const t = await templateSections(storeId, key, { suffix })
  // A product template's one `MainProduct` (our buy box) is drawn plain too (`main-product/`).
  const ours = (item: { type: string; props?: unknown }, i: number, all: { type: string }[]) =>
    (key === 'product' &&
      item.type === 'MainProduct' &&
      all.findIndex((x) => x.type === 'MainProduct') === i) ||
    // A blog template's one `MainBlog`, and our image banner anywhere (`own/`).
    (key === 'blog' &&
      item.type === 'MainBlog' &&
      all.findIndex((x) => x.type === 'MainBlog') === i) ||
    // An article template's one `MainArticle`, and the 404 template's one `MainNotFound`.
    (key === 'article' &&
      item.type === 'MainArticle' &&
      all.findIndex((x) => x.type === 'MainArticle') === i) ||
    (key === 'not_found' &&
      item.type === 'MainNotFound' &&
      all.findIndex((x) => x.type === 'MainNotFound') === i) ||
    // A collection template's one `MainCollection`, unless its section frame is set.
    (key === 'collection' &&
      item.type === 'MainCollection' &&
      all.findIndex((x) => x.type === 'MainCollection') === i &&
      !(item as { props?: { settings?: unknown } }).props?.settings) ||
    OWN_SECTIONS.has(item.type)
  if (!t.bound.content.every((item, i, all) => item.type === 'LiquidSection' || ours(item, i, all)))
    return null
  return (await attachImageMedia(storeId, t.bound, false)).content
}

type Seo = {
  title: string
  description: string | undefined
  canonical: string
  ogUrl: string | null
  /** `og:type`: a product page's is `product`; every other page's `website`. */
  ogType?: string
  jsonLd: unknown
  /** A product's own share pictures (else the store's); its price tags and Markdown copy. */
  images?: { url: string; alt: string }[]
  extraHead?: string
  /** A robots directive when the page is indexable otherwise (`noindex, follow`). */
  robots?: string
}

/** The page, or why it goes to the React page instead (sent back as `x-plain-skip-reason`). */
type PlainResult = { html: string; status?: number } | { skip: string }

const skip = (reason: string): PlainResult => ({ skip: reason })

/** Our own sections a plain page draws anywhere in a template (`own/`). */
const OWN_SECTIONS: ReadonlySet<string> = new Set(['ImageBanner'])

/**
 * The page; a path whose page does not exist gets the theme's 404 page (`not_found`, our
 * `MainNotFound`) with status 404, counted for the Broken links tab as `not-found.tsx` counts it
 * (`noteNotFoundRequest`). When the 404 page itself cannot go out plain, React draws (and counts) it.
 */
export async function renderPlainPage(storeId: string, search = ''): Promise<PlainResult> {
  const page = await drawPage(storeId, search, false)
  if (!('skip' in page) || page.skip !== 'not-found') return page
  const missing = await drawPage(storeId, search, true)
  if ('skip' in missing) return page
  await noteNotFoundRequest(storeId)
  return { html: missing.html, status: 404 }
}

/** What a plain page draws: a path's kind, or the 404 page. */
type DrawKind = PlainKind | 'notFound'

async function drawPage(storeId: string, search: string, missing: boolean): Promise<PlainResult> {
  const h = await headers()
  const path = h.get('x-pathname') ?? '/'
  const kind: DrawKind | null = missing ? 'notFound' : plainKind(path)
  if (!kind) return skip('path')
  const current = await storeRow(storeId)
  if (!current) return skip('store')
  const prefs = parsePreferences(current.preferences)
  if (!prefs.delivery.plainHtml) return skip('switch-off')

  // Our widgets, drawn by the island's modules (docs: phase 2).
  const marketBanner =
    parseMarketSettings(current.preferences).suggestMarket && (await liveMarketCount(storeId)) > 1
  const inboxChat = inboxLauncherOf(current.apps)
  // The Inbox app's chat wins over Chatwoot's, as on the React page.
  const chatwoot = inboxChat ? null : await chatwootChatFor(storeId, current.apps)
  if (await abThemeId(storeId)) return skip('theme-ab-test')
  // The Cart drawer app (`lib/cart-frame.ts`): its sticky button and a draft opened through the
  // preview link are React's; a published drawer opens here in a frame.
  const cartApp = await liveCartDrawersCached(storeId)
  if (cartApp.sticky) return skip('cart-sticky')
  if (cartApp.installed && (await cookies()).has(CART_PREVIEW_COOKIE)) return skip('cart-preview')
  const cartFrame = cartApp.installed && cartApp.a !== null
  const themeId = await liveThemeId(storeId)
  if (!themeId) return skip('no-theme')
  const theme = await storeRead(storeId, 'live-theme-settings', (tx) =>
    liveThemeSettings(tx, storeId),
  )
  const embeds = await storeRead(
    storeId,
    'app-embed-sources',
    (tx) => appEmbedSourcesForStore(tx, storeId),
    { size: 4096 },
  )
  const resolved = resolveAppEmbeds(embeds, theme.appEmbeds)
  // Only an embed that draws on this kind of page sends it to React (`drawsOn`), and only one
  // this page cannot draw itself (`embeds.ts`).
  if (
    embedOnFor(
      resolved.filter(
        (e) =>
          !PLAIN_EMBEDS.has(e.embed.type) &&
          // On a product page these draw inside the buy box, which the page writes itself.
          !(kind === 'product' && MAIN_PRODUCT_EMBEDS.has(e.embed.type)) &&
          // On a listing these draw nothing (the tier cards are the product page's).
          !(kind === 'collection' && LISTING_SILENT_EMBEDS.has(e.embed.type)) &&
          // The EMI embed draws nothing itself: on a listing only its "on cards" line shows.
          !(kind === 'collection' && e.embed.type === EMI_EMBED && !emiPlacement(theme).onCards),
      ),
      // A policy is a content page as far as embeds go.
      kind === 'policy' ? 'page' : kind === 'notFound' ? 'not-found' : kind,
    )
  ) {
    return skip('app-embed')
  }

  // The page this path shows, as the React route finds it.
  const handle = kind === 'page' ? plainPageHandle(path) : null
  if (handle && policyTypeOfHandle(handle)) return skip('policy')
  const found = handle ? await pageRow(storeId, handle) : null
  if (kind === 'page' && !found?.publishedAt) return skip('not-found')
  // `/policies/<type>`: our own page (no theme template) between the theme's header and footer.
  const policyType = kind === 'policy' ? plainPolicyType(path) : null
  const policy = policyType ? await pageRow(storeId, policyType) : null
  if (kind === 'policy' && !policy?.publishedAt) return skip('not-found')
  const productHandle = kind === 'product' ? plainProductHandle(path) : null
  const productFound = productHandle ? await productRow(storeId, productHandle) : null
  if (kind === 'product' && !productFound) return skip('not-found')
  const blogHandle = kind === 'blog' ? plainBlogHandle(path) : null
  const blogPage = blogHandle
    ? await loadPlainBlog(storeId, blogHandle, new URLSearchParams(search), await requestOrigin())
    : null
  if (blogPage && 'skip' in blogPage) return skip(blogPage.skip)
  const collectionHandle = kind === 'collection' ? plainCollectionHandle(path) : null
  const collectionPage = collectionHandle
    ? await loadPlainCollection(
        storeId,
        collectionHandle,
        new URLSearchParams(search),
        await requestOrigin(),
        current.name,
      )
    : null
  if (collectionPage && 'skip' in collectionPage) return skip(collectionPage.skip)
  const articleHandles = kind === 'article' ? plainArticleHandles(path) : null
  const articlePage = articleHandles
    ? await loadPlainArticle(
        storeId,
        articleHandles[0],
        articleHandles[1],
        new URLSearchParams(search),
        await requestOrigin(),
      )
    : null
  if (articlePage && 'skip' in articlePage) return skip(articlePage.skip)
  // `/collections`: Next's own list (no theme template) between the theme's header and footer.
  const tiles =
    kind === 'collections'
      ? await storeRead(storeId, 'plain-collections-index', (tx) => listCollections(tx))
      : null
  const key: TemplateKey =
    kind === 'home'
      ? 'home'
      : kind === 'product'
        ? 'product'
        : kind === 'blog'
          ? 'blog'
          : kind === 'collection'
            ? 'collection'
            : kind === 'article'
              ? 'article'
              : kind === 'notFound'
                ? 'not_found'
                : 'page'

  const [content, headerContent, footerContent] = await Promise.all([
    policy || tiles
      ? []
      : liquidOnly(
          storeId,
          key,
          productFound
            ? productFound.templateSuffix
            : blogPage
              ? blogPage.suffix
              : collectionPage
                ? collectionPage.suffix
                : articlePage
                  ? articlePage.suffix
                  : found?.templateSuffix,
        ),
    liquidOnly(storeId, 'header'),
    liquidOnly(storeId, 'footer'),
  ])
  if (!content || !headerContent || !footerContent) return skip('own-section')
  // The product page's buy box: its data, or why it is React's for now.
  const mainItem = content.find((item) => item.type === 'MainProduct')
  const buyBox =
    productHandle && mainItem ? await loadMainProduct(storeId, productHandle, mainItem.props) : null
  if (buyBox && 'skip' in buyBox) return skip(buyBox.skip)
  const productSheets = kind === 'product' ? await mainProductStylesheetUrls(storeId, themeId) : []
  // The theme's own cookie banner asks for consent (the shim answers it); without one, ours does.
  const themeBanner = footerContent.some((item) => item.props.sectionType === 'cookie-banner')
  const layout = await liquidLayoutFor(storeId, themeId)
  if (!layout) return skip('not-imported')

  const split = await liquidSplit(key, false)
  const [mainDrawn, headerDrawn, footerDrawn] = await Promise.all([
    renderLiquidSections(storeId, themeId, key, content, { ...split, end: Infinity }),
    renderLiquidSections(storeId, themeId, 'header', headerContent, WHOLE_TEMPLATE),
    renderLiquidSections(storeId, themeId, 'footer', footerContent, WHOLE_TEMPLATE),
  ])
  if (!mainDrawn || !headerDrawn || !footerDrawn) return skip('not-imported')
  // Copies: the sections may come from a cache, and the reviews widget is this request's.
  const [main, header, footer] = [new Map(mainDrawn), new Map(headerDrawn), new Map(footerDrawn)]
  // The Reviews app's widget in a theme's reviews slot on a product page (Judge.me's block):
  // written into the first one, in document order, as React's portal fills it.
  const reviewsWidget =
    buyBox && !('skip' in buyBox) && buyBox.reviewsWidget
      ? reviewsWidgetHtml({ ...buyBox.reviewsWidget, storeName: current.name })
      : null
  let reviewsFilled = false
  if (reviewsWidget) {
    for (const m of [header, main, footer]) {
      for (const [id, s] of m) {
        const filled = reviewsFilled ? null : fillReviewsSlot(s.html, reviewsWidget)
        if (filled !== null) {
          m.set(id, { ...s, html: filled })
          reviewsFilled = true
        }
      }
    }
  }
  // Any other widget drawn into a theme app block's slot (the reviews carousel, product offers)
  // is React's, and so is a reviews slot with no widget written into it.
  const slots = [main, header, footer].flatMap((m) =>
    [...m.values()].flatMap((s) =>
      s.html.includes(APP_BLOCK_SLOT_ATTR) ? appBlockSlots(s.html) : [],
    ),
  )
  if (slots.some((slot) => slot !== 'reviews') || (slots.length > 0 && !reviewsFilled)) {
    return skip('app-block')
  }
  // A pre-order note under a theme's own product form (`LiquidPreorderNote`) is React's for now.
  if (
    buyBox?.input.preorder?.note &&
    [main, header, footer].some((m) => [...m.values()].some((s) => s.html.includes('/cart/add')))
  ) {
    return skip('main-product:preorder-liquid-note')
  }
  // Our own sections, written now so one this port cannot draw sends the page to React.
  const ownHtml = new Map<string, string>()
  const ownPieces = new Set<
    'frame' | 'imageBanner' | 'blog' | 'collection' | 'article' | 'collections' | 'notFound'
  >()
  for (const [i, item] of content.entries()) {
    let drawn: string | null = null
    if (item.type === 'ImageBanner') {
      drawn = imageBannerHtml(item.props as Record<string, unknown>, i === 0)
      ownPieces.add('frame').add('imageBanner')
    } else if (item.type === 'MainBlog' && blogPage && !('skip' in blogPage)) {
      drawn = blogMainHtml(blogPage.blog)
      ownPieces.add('blog')
    } else if (item.type === 'MainArticle' && articlePage && !('skip' in articlePage)) {
      drawn = articleMainHtml(articlePage.article)
      ownPieces.add('article')
    } else if (item.type === 'MainNotFound' && kind === 'notFound') {
      drawn = notFoundMainHtml()
      ownPieces.add('notFound')
    } else if (item.type === 'MainCollection' && collectionPage && !('skip' in collectionPage)) {
      const props = item.props as Record<string, unknown>
      const kept = props._themeSections
      if (Array.isArray(kept) && kept.length > 0) return skip('own:MainCollection:theme-sections')
      const settings: PlainCollectionSettings = {
        showBreadcrumbs: props.showBreadcrumbs !== false,
        showFilters: props.showFilters !== false,
        showSort: props.showSort !== false,
        uppercaseTitle: props.uppercaseTitle === true,
        columns: typeof props.columns === 'number' ? props.columns : null,
        columnsMobile: typeof props.columnsMobile === 'number' ? props.columnsMobile : null,
      }
      const handles = collectionPage.collection.handles
      const cards = handles.length ? await themeCardsFor(storeId, { handles, sections: [] }) : null
      drawn = collectionMainHtml(collectionPage.collection, settings, cards)
      ownPieces.add('collection')
    } else continue
    if (drawn === null) return skip(`own:${item.type}`)
    ownHtml.set(String(item.props.id), drawn)
  }
  for (const item of [...headerContent, ...footerContent]) {
    if (item.type !== 'ImageBanner') continue
    const drawn = imageBannerHtml(item.props as Record<string, unknown>, false)
    if (drawn === null) return skip(`own:${item.type}`)
    ownPieces.add('frame').add('imageBanner')
    ownHtml.set(String(item.props.id), drawn)
  }
  const draw = (items: typeof content, html: Map<string, LiquidSectionHtml>) =>
    items
      .map((item) => {
        const own = ownHtml.get(String(item.props.id))
        if (own !== undefined && item.type !== 'LiquidSection') return own
        if (item.type === 'MainProduct') {
          if (!buyBox || 'skip' in buyBox) return ''
          // The theme's own product stylesheets first, as the React page links them.
          return (
            productSheets
              .map((href) => `<link rel="stylesheet" href="${escapeHtml(href)}">`)
              .join('') +
            mainProductHtml(buyBox.input, {
              aboveBuy: buyBox.breaks
                ? breaksHtml(
                    buyBox.breaks,
                    (paise) => formatStoreMoney(paise, buyBox.input.moneyFormat),
                    buyBox.input.moneyFormat,
                    buyBox.input.pricing,
                  )
                : undefined,
              // The EMI & offers widget under each variant's price, as React's `EmiOffers`.
              underPrice: buyBox.emi
                ? (v) => emiCardsHtml(buyBox.emi as PlainEmi, v.pricePaise ?? 0)
                : undefined,
            })
          )
        }
        const s = html.get(String(item.props.id))
        return s ? placed(s) : ''
      })
      .join('')

  if (tiles) ownPieces.add('collections')
  const origin = await requestOrigin()
  const seo: Seo =
    buyBox && !('skip' in buyBox)
      ? await productSeo(storeId, origin, current.name, buyBox)
      : policy
        ? await policySeo(current.name, policyType ?? '', policy)
        : blogPage && !('skip' in blogPage)
          ? {
              ...blogPage.seo,
              title: `${blogPage.seo.title} | ${current.name}`,
              ogUrl: blogPage.seo.canonical,
            }
          : collectionPage && !('skip' in collectionPage)
            ? {
                title: `${collectionPage.seo.title} | ${current.name}`,
                description: collectionPage.seo.description,
                canonical: collectionPage.seo.canonical,
                ogUrl: collectionPage.seo.canonical,
                jsonLd: collectionPage.seo.jsonLd,
                ...(collectionPage.seo.robots ? { robots: collectionPage.seo.robots } : {}),
                ...(collectionPage.seo.images ? { images: collectionPage.seo.images } : {}),
              }
            : articlePage && !('skip' in articlePage)
              ? {
                  title: `${articlePage.seo.title} | ${current.name}`,
                  description: articlePage.seo.description,
                  canonical: articlePage.seo.canonical,
                  ogUrl: articlePage.seo.canonical,
                  ogType: 'article',
                  jsonLd: articlePage.seo.jsonLd,
                  extraHead: articlePage.seo.extraHead,
                  ...(articlePage.seo.images ? { images: articlePage.seo.images } : {}),
                }
              : tiles
                ? await collectionsSeo(current.name)
                : kind === 'notFound'
                  ? {
                      // A 404 points nowhere: no canonical, no `og:url` (as Next's 404).
                      title: `${notFoundContent.title} | ${current.name}`,
                      description: notFoundContent.description(current.name),
                      canonical: '',
                      ogUrl: null,
                      jsonLd: null,
                      robots: 'noindex, nofollow',
                    }
                  : await seoFor(storeId, origin, current.name, prefs, found)
  const images = seo.images ?? (await storeShareImages(storeId)) ?? []
  const jar = await cookies()
  const mode = resolveThemeMode(jar.get(THEME_COOKIE)?.value, theme.darkMode)
  const viewport = themeViewport(theme, mode)
  const privacy = parseCustomerPrivacySettings(current.preferences)
  // Shopify's model: the banner only where the visitor's region requires consent.
  const consentRegionNow = await requestRegion(storeId, h)
  const consent = storedConsentOf(consentRegionNow, jar.get(CONSENT_COOKIE)?.value)
  const nonce = h.get(NONCE_HEADER) ?? ''
  const n = nonce ? ` nonce="${escapeHtml(nonce)}"` : ''
  const lang = h.get(MARKET_HEADERS.locale) ?? 'en'
  const favicon = layout.favicon ?? theme.brand.favicon?.url ?? null
  const umami = umamiTrackerOf(current.apps)
  const v = prefs.verification
  const themeColors = Array.isArray(viewport.themeColor)
    ? viewport.themeColor
    : viewport.themeColor
      ? [{ color: String(viewport.themeColor) }]
      : []

  // `ourFonts`: our families the page names (`theme-fonts.ts`), known once the body is written.
  const headWith = (ourFonts: string | null) =>
    [
      '<meta charset="utf-8">',
      '<meta name="viewport" content="width=device-width, initial-scale=1">',
      // Before the theme's own CSS, where the React page has our global stylesheet.
      `<style>${THEME_COMPAT_CSS}</style>`,
      // Our own sections' rules, where the React page has the blocks stylesheet (`own/css.ts`).
      ownCss(ownPieces),
      `<title>${escapeHtml(seo.title)}</title>`,
      meta('description', seo.description),
      seo.canonical ? `<link rel="canonical" href="${escapeHtml(origin + seo.canonical)}">` : '',
      searchIndexable(prefs)
        ? meta('robots', seo.robots)
        : meta('robots', 'noindex, nofollow'),
      meta('google-site-verification', v.google),
      meta('msvalidate.01', v.bing),
      meta('facebook-domain-verification', v.meta),
      meta('p:domain_verify', v.pinterest),
      meta('og:type', seo.ogType ?? 'website', 'property'),
      meta('og:site_name', current.name, 'property'),
      meta('og:title', seo.title, 'property'),
      meta('og:description', seo.description, 'property'),
      seo.ogUrl ? meta('og:url', origin + seo.ogUrl, 'property') : '',
      ...images.flatMap((i) => [
        meta('og:image', new URL(i.url, origin).href, 'property'),
        meta('og:image:alt', i.alt, 'property'),
      ]),
      meta('twitter:card', images.length ? 'summary_large_image' : 'summary'),
      meta('twitter:title', seo.title),
      meta('twitter:description', seo.description),
      ...images.map((i) => meta('twitter:image', new URL(i.url, origin).href)),
      seo.extraHead ?? '',
      viewport.colorScheme ? meta('color-scheme', String(viewport.colorScheme)) : '',
      ...themeColors.map((t) =>
        'media' in t && t.media
          ? `<meta name="theme-color" media="${escapeHtml(t.media)}" content="${escapeHtml(t.color)}">`
          : meta('theme-color', t.color),
      ),
      // The font files come from fonts.gstatic.com: connect before the stylesheets ask for them
      // (the theme's own preconnect comes later, inside its head).
      layout.fontsHref || ourFonts || layout.head.includes('fonts.googleapis.com')
        ? '<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>'
        : '',
      layout.fontsHref ? `<link rel="stylesheet" href="${escapeHtml(layout.fontsHref)}">` : '',
      ourFonts ? `<link rel="stylesheet" href="${escapeHtml(ourFonts)}">` : '',
      favicon ? `<link rel="icon" href="${escapeHtml(favicon)}">` : '',
      `<script${n}>${liquidShim({
        ...shimConsentOf(consent, privacy.bannerVersion, consentRegionNow),
        prefix: '',
        cartFrame,
      })}</script>`,
      layout.head,
    ].join('')

  const headerHtml = draw(headerContent, header)
  const wrappedHeader = layout.headerWrapper
    ? `<${layout.headerWrapper.tag}${attrs(layout.headerWrapper.attrs)}>${headerHtml}</${layout.headerWrapper.tag}>`
    : headerHtml
  const graph = seo.jsonLd
    ? `<script type="application/ld+json">${jsonLd(seo.jsonLd).__html}</script>`
    : ''
  const island = `<script${n}>${islandScript({
    bannerVersion: privacy.bannerVersion,
    region: consentRegionNow,
    tracking: {
      ga4: prefs.tracking.ga4,
      gtm: prefs.tracking.gtm,
      metaPixel: prefs.tracking.metaPixel,
      googleAds: prefs.tracking.googleAds ?? '',
    },
    umami,
    pixels: await storePixels(storeId, current.apps),
    experiments: Object.keys((await requestExperiments(storeId)).assignments),
    chat: inboxChat ? chatModuleSpec(inboxChat, current.name) : null,
    chatwoot,
    consentBanner: themeBanner ? null : { message: privacy.bannerMessage },
    marketBanner,
    locale: lang,
  })}</script>`

  // The app embeds this page draws itself, after the footer like `<AppEmbeds>` on the React page.
  const plainEmbeds = await Promise.all(
    resolved
      .filter((e) => e.enabled && PLAIN_EMBEDS.has(e.embed.type))
      .map(async (e) =>
        reviewsTabHtml(
          reviewsTabProps(e.props),
          (await appEmbedData(storeId, e.embed.type, e.props)) as ReviewsTabData | null,
        ),
      ),
  )

  const mainHtml = policy
    ? policyMainHtml(policy)
    : tiles
      ? collectionsIndexHtml(tiles)
      : draw(content, main)
  const footerHtml = draw(footerContent, footer)
  // The home page's one h1: the theme's, else the store name, hidden (`home-heading.ts`).
  const heading =
    kind === 'home'
      ? fallbackHomeHeading(current.name, [
          layout.beforeHeader,
          wrappedHeader,
          mainHtml,
          footerHtml,
          layout.afterFooter,
        ])
      : ''
  const body = [
    `<body${attrs(layout.bodyAttrs)}>`,
    layout.beforeHeader,
    wrappedHeader,
    `<main id="MainContent" tabindex="-1"${attrs(withoutId(layout.mainAttrs))}>`,
    mainHtml,
    // After the sections, so a theme's `main > .shopify-section:first-child` rules still match.
    heading,
    graph,
    // The buy box's script (variant picking, gallery, Add to cart), after its markup.
    buyBox && !('skip' in buyBox) ? `<script${n}>${MAIN_PRODUCT_ISLAND}</script>` : '',
    // The Quantity breaks cards' script, after the box's (it hands the box the tier's add).
    buyBox && !('skip' in buyBox) && buyBox.breaks ? `<script${n}>${BREAKS_ISLAND}</script>` : '',
    // The EMI sheet's data and script, after the box's (it buys through the box's \`wcEmi\`).
    buyBox && !('skip' in buyBox) && buyBox.emi
      ? `${emiDataScript(buyBox.emi)}<script${n}>${EMI_ISLAND}</script>`
      : '',
    // The PIN code delivery check's script, when the box draws the check.
    buyBox && !('skip' in buyBox) && buyBox.input.settings.showDeliveryEstimate
      ? `<script${n}>${DELIVERY_ISLAND}</script>`
      : '',
    // The reviews widget's script (chips, votes, the write form), when the page has the widget.
    reviewsFilled ? `<script${n}>${REVIEWS_ISLAND}</script>` : '',
    // The listing's filters, sort menu and drawer (`COLLECTION_ISLAND`).
    ownPieces.has('collection') ? `<script${n}>${COLLECTION_ISLAND}</script>` : '',
    '</main>',
    footerHtml,
    layout.afterFooter,
    plainEmbeds.join(''),
    inboxChat ? chatLauncherHtml(inboxChat) : '',
    island,
    '</body></html>',
  ].join('')
  // The compat CSS names our default body font (`--font-body`), which Dawn's `.rte` reads.
  // Families the theme links itself (its font link, its head) are left to it (`theme-fonts.ts`).
  const head = headWith(
    ourFontsHref(THEME_COMPAT_CSS + layout.head + body, `${layout.fontsHref ?? ''} ${layout.head}`),
  )
  // Each run of the theme's stylesheet links with no other CSS between them is one request
  // (`theme-css.ts`); the whole page at once, so runs across sections join too.
  // `<html lang>` with the market's country (`en-IN`), unless the theme names its own.
  const htmlAttrs: Attrs = { lang, ...layout.htmlAttrs }
  htmlAttrs.lang = themeHtmlLang(layout.htmlAttrs.lang, lang, h)
  const html = bundleThemeStylesheets(
    `<!DOCTYPE html><html${attrs(htmlAttrs)}><head>${head}</head>${body}`,
  )
  return { html }
}

/** The collections list's title, description and canonical, as its `generateMetadata` writes them. */
async function collectionsSeo(storeName: string): Promise<Seo> {
  const canonical = await marketCanonical('/collections')
  return {
    title: `${collectionsContent.indexTitle} | ${storeName}`,
    description: collectionsContent.indexDescription(storeName),
    canonical,
    ogUrl: canonical,
    jsonLd: null,
  }
}

/** A policy page's title, description and canonical, as `policies/[type]/page.tsx` writes them. */
async function policySeo(
  storeName: string,
  type: string,
  found: NonNullable<Awaited<ReturnType<typeof pageRow>>>,
): Promise<Seo> {
  const canonical = await marketCanonical(`/policies/${type}`)
  return {
    title: `${found.seoTitle || found.title} | ${storeName}`,
    description: metaDescription(
      found.seoDescription || richTextToPlainText(parseRichText(found.body)),
    ),
    canonical,
    ogUrl: canonical,
    jsonLd: null,
  }
}

/** `<main>`'s theme attributes without the id and tabindex this page sets itself. */
function withoutId(list: Attrs): Attrs {
  const { id: _id, tabindex: _tabindex, ...rest } = list
  return rest
}

/** Title, description, canonical and structured data, as the React route's metadata writes them. */
async function seoFor(
  storeId: string,
  origin: string,
  storeName: string,
  prefs: ReturnType<typeof parsePreferences>,
  found: Awaited<ReturnType<typeof pageRow>>,
): Promise<Seo> {
  if (found) {
    const canonical = await marketCanonical(`/pages/${found.handle}`)
    return {
      title: `${found.seoTitle || found.title} | ${storeName}`,
      // A page built from theme sections has no body: the store's description, as Shopify's
      // `page_description` falls back to the shop's.
      description:
        metaDescription(found.seoDescription || richTextToPlainText(parseRichText(found.body))) ??
        (prefs.seo.description || undefined),
      canonical,
      ogUrl: canonical,
      jsonLd: null,
    }
  }
  const identity = await homeIdentity(storeId, origin)
  const canonical = await marketCanonical('/')
  return {
    title: prefs.seo.title || storeName,
    description: prefs.seo.description || undefined,
    canonical,
    ogUrl: canonical,
    jsonLd: storeGraph(identity),
  }
}
