/** SOURCE OF TRUTH: sales channel catalog — WHAT: one item per sellable variant for Meta, Google and OpenAI / WHY: one feed shape for every channel */
/**
 * The catalog a sales channel receives: one item per sellable variant of every live product,
 * in the fields Meta, Google and OpenAI share (id, title, description, link, image, price,
 * availability, brand, GTIN). AI agents see only what Agentic sales → Controls leaves visible;
 * social channels see every live product.
 */
import { createHash } from 'node:crypto'
import {
  collectionProduct,
  inventoryLevel,
  media,
  product,
  productMedia,
  type StoreTx,
  sellableLevel,
  store,
  type VariantPreorderOverride,
  variant,
} from '@commerce/db'
import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm'
import { notSystemTest } from '../catalog/system-test'
import { campaignApplies } from '../preorder/campaigns'
import { campaignsByIds } from '../preorder/campaigns-service'
import { isLaunched } from '../preorder/launch'
import { resolvePreorderSettings, resolveShipDate } from '../preorder/settings'
import { seoBodyText } from '../seo/checks'
import type { AgentControls } from './client'

export type ChannelItem = {
  /** Our variant id: stable, and what the platform keys the item by. */
  id: string
  /** The product id, so platforms group variants of one product. */
  groupId: string
  title: string
  description: string
  link: string
  imageLink: string | null
  additionalImages: string[]
  pricePaise: number
  /** The MRP when the price is below it (shown struck out). */
  mrpPaise: number | null
  /** `preorder`: sold out, still selling as a pre-order: a campaign open to this channel (#143) or the product's own settings. */
  availability: 'in_stock' | 'out_of_stock' | 'preorder'
  /**
   * When a pre-order ships (ISO); absent when the shop gave no date or it has
   * passed. Google limits a pre-order without one, so the admin's ship date matters.
   */
  availableFrom?: string | undefined
  quantity: number | null
  brand: string
  gtin: string | null
  sku: string | null
}

/** Platforms cap descriptions; 5,000 characters is Google's and Meta's limit. */
const DESCRIPTION_MAX = 5000
/** A sync sends at most this many items; more is a catalog for the full feed APIs, not this. */
const CATALOG_MAX_ITEMS = 10_000

const absolute = (url: string, origin: string) =>
  /^https?:\/\//i.test(url) ? url : `${origin.replace(/\/$/, '')}/${url.replace(/^\//, '')}`

const DAY_MS = 86_400_000

/**
 * The day to tell a feed, or undefined. "Ships in N days" moves every day, and each move would
 * send the whole pre-order catalog again: it is rounded up to the next Monday, so it changes
 * once a week and never promises too early. A feed takes a date at most a year ahead.
 */
export function feedShipDay(
  ship: { shipDate: Date | null; shipsInDays: number | null },
  now: Date = new Date(),
): string | undefined {
  const date = resolveShipDate(ship, now)
  if (!date || date <= now || date.getTime() - now.getTime() > 365 * DAY_MS) return undefined
  // The shop's own date is midnight in its zone (18:30 UTC the day before in India): sent as it
  // is, since cutting it to a UTC day would tell the feed one day early.
  if (ship.shipDate) return date.toISOString()
  const day = Math.floor(date.getTime() / DAY_MS)
  // 1 January 1970 was a Thursday, so day 4 was a Monday.
  return new Date((day + ((7 - ((day + 3) % 7)) % 7)) * DAY_MS).toISOString()
}

/** What changed in an item since the last sync. */
export const itemHash = (item: ChannelItem): string =>
  createHash('sha256').update(JSON.stringify(item)).digest('base64url').slice(0, 22)

export async function buildChannelCatalog(
  tx: StoreTx,
  storeId: string,
  opts: {
    origin: string
    agents?: AgentControls | undefined
    /** Only these products (by handle), e.g. a search's results for the store endpoint. */
    handles?: string[] | undefined
  },
): Promise<ChannelItem[]> {
  const [s] = await tx.select({ name: store.name }).from(store).where(eq(store.id, storeId))
  const controls = opts.agents
  const where = [eq(product.status, 'active'), notSystemTest, eq(product.isGiftCard, false)]
  if (controls?.hideTagged && controls.hiddenTags.length)
    where.push(sql`not (${product.tags} && ${sql.param(controls.hiddenTags)}::text[])`)
  if (opts.handles) {
    if (!opts.handles.length) return []
    where.push(inArray(product.handle, opts.handles))
  }
  if (controls?.visibility === 'collections') {
    if (!controls.collectionIds.length) return []
    where.push(
      sql`exists (select 1 from ${collectionProduct} where ${collectionProduct.productId} = ${product.id} and ${collectionProduct.collectionId} = any(${sql.param(controls.collectionIds)}::uuid[]))`,
    )
  }
  const products = await tx
    .select({
      id: product.id,
      handle: product.handle,
      title: product.title,
      description: product.description,
      seoDescription: product.seoDescription,
      vendor: product.vendor,
      launchAt: product.launchAt,
      preorderCampaignId: product.preorderCampaignId,
      preorderEnabled: product.preorderEnabled,
      preorderShipDate: product.preorderShipDate,
      preorderShipsInDays: product.preorderShipsInDays,
      preorderLimit: product.preorderLimit,
      preorderButtonLabel: product.preorderButtonLabel,
      preorderPaymentMode: product.preorderPaymentMode,
      preorderDepositPaise: product.preorderDepositPaise,
      preorderDepositPercent: product.preorderDepositPercent,
      preorderOwn: product.preorderOwn,
    })
    .from(product)
    .where(and(...where))
    .orderBy(asc(product.title))
    .limit(CATALOG_MAX_ITEMS)
  if (!products.length) return []
  const ids = products.map((p) => p.id)

  const [variants, images, stock] = await Promise.all([
    tx
      .select({
        id: variant.id,
        productId: variant.productId,
        title: variant.title,
        pricePaise: variant.pricePaise,
        mrpPaise: variant.mrpPaise,
        barcode: variant.barcode,
        sku: variant.sku,
        trackInventory: variant.trackInventory,
        preorderOverride: variant.preorderOverride,
        imageUrl: media.url,
      })
      .from(variant)
      .leftJoin(media, eq(media.id, variant.mediaId))
      .where(
        and(
          inArray(variant.productId, ids),
          isNull(variant.archivedAt),
          eq(variant.hiddenOnStore, false),
        ),
      )
      .orderBy(asc(variant.position)),
    tx
      .select({ productId: productMedia.productId, url: media.url })
      .from(productMedia)
      .innerJoin(media, eq(media.id, productMedia.mediaId))
      .where(inArray(productMedia.productId, ids))
      .orderBy(asc(productMedia.position)),
    tx
      .select({
        variantId: inventoryLevel.variantId,
        available: sql<number>`coalesce(sum(${inventoryLevel.onHand} - ${inventoryLevel.reserved}), 0)::int`,
      })
      .from(inventoryLevel)
      .where(sellableLevel)
      .groupBy(inventoryLevel.variantId),
  ])

  const imagesOf = new Map<string, string[]>()
  for (const i of images) {
    const list = imagesOf.get(i.productId) ?? []
    list.push(absolute(i.url, opts.origin))
    imagesOf.set(i.productId, list)
  }
  const available = new Map(stock.map((r) => [r.variantId, r.available]))
  const byProduct = new Map(products.map((p) => [p.id, p]))
  // Pre-order campaigns open to this feed: AI agents (with controls) or the social catalogs.
  const campaigns = await campaignsByIds(
    tx,
    products.map((p) => p.preorderCampaignId),
  )
  const channel = controls ? 'ai_agents' : 'social'
  /**
   * What a sold-out variant still sells as, by the product page's rule (`purchasableFor` in the
   * storefront's catalog): launched, pre-order on, and units left under the limit. The terms are
   * the campaign's, else the product's own. Null is out of stock here, also when a running
   * campaign is kept off this channel.
   */
  const preorderTerms = (
    p: (typeof products)[number],
    override: VariantPreorderOverride | null,
    free: number,
  ) => {
    const c = (p.preorderCampaignId && campaigns.get(p.preorderCampaignId)) || null
    const open = campaignApplies(c, { marketId: undefined, channel })
    if (!isLaunched(p.launchAt) || (c?.status === 'active' && !open)) return null
    const terms = resolvePreorderSettings(p, override, open ? c : null)
    const committed = Math.max(0, -free)
    return terms.enabled && (terms.limit == null || committed < terms.limit) ? terms : null
  }

  const items: ChannelItem[] = []
  for (const v of variants) {
    const p = byProduct.get(v.productId)
    // Feeds need a price, so a variant listed without one (#913) stays out until it has one.
    if (!p || v.pricePaise == null) continue
    const gallery = imagesOf.get(p.id) ?? []
    const own = v.imageUrl ? absolute(v.imageUrl, opts.origin) : null
    const free = available.get(v.id) ?? 0
    const qty = v.trackInventory ? Math.max(0, free) : null
    const single = variants.filter((x) => x.productId === p.id).length === 1
    const preorder = qty === 0 ? preorderTerms(p, v.preorderOverride, free) : null
    const availableFrom = preorder ? feedShipDay(preorder) : undefined
    const body = seoBodyText(p.description) || p.seoDescription || p.title
    items.push({
      id: v.id,
      groupId: p.id,
      title: (single || v.title === 'Default' ? p.title : `${p.title} - ${v.title}`).slice(0, 150),
      description: body.slice(0, DESCRIPTION_MAX),
      link: `${opts.origin.replace(/\/$/, '')}/products/${p.handle}${single ? '' : `?variant=${v.id}`}`,
      imageLink: own ?? gallery[0] ?? null,
      additionalImages: gallery.filter((g) => g !== own).slice(0, 10),
      pricePaise: v.pricePaise,
      mrpPaise: v.mrpPaise && v.mrpPaise > v.pricePaise ? v.mrpPaise : null,
      availability: qty === null || qty > 0 ? 'in_stock' : preorder ? 'preorder' : 'out_of_stock',
      ...(availableFrom ? { availableFrom } : {}),
      quantity: qty,
      brand: p.vendor?.trim() || s?.name || '',
      gtin: v.barcode?.trim() || null,
      sku: v.sku?.trim() || null,
    })
  }
  return items
}

/** "1999.00 INR": the price format Meta and OpenAI read. */
export const priceText = (paise: number, currency = 'INR') =>
  `${(paise / 100).toFixed(2)} ${currency}`
