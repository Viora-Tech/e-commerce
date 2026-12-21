import {
  type InventoryReason,
  type ProductStatus,
  type ProductWrite,
  type VariantBox,
  variantTitle,
  type WeightUnit,
} from '@commerce/core/catalog'
import { ownFields } from '@commerce/core/preorder'
import { isRichTextEmpty, parseRichText, type RichTextValue, richTextKey } from '@commerce/richtext'
import type { productFormContent } from '@/data/product-form'
import { rupees } from '@/data/products'
import type { api } from '@/lib/api-client'
import { liftTax, type ProductTax } from './product-tax'
import { validVariantLimit } from './variant-preorder-limit'
import { DEFAULT_WEIGHT_UNIT, fromGrams, toGrams } from './weight-units'

export type LoadedProduct = NonNullable<Awaited<ReturnType<typeof api.products.get>>>

/** Store-wide values the form suggests (vendors, option names and values) and the GST defaults. */
export type Facets = Awaited<ReturnType<typeof api.products.facets>>

export type OptionRow = { id?: string | undefined; name: string; values: string[] }

/** A saved variant's counts as the page loaded them. `bundle`: made from other items, its count follows theirs. */
export type LoadedStock = { onHand: number; held: number; bundle: boolean }

export type VariantRow = {
  id?: string | undefined
  optionValues: string[]
  price: string
  mrp: string
  cost: string
  sku: string
  barcode: string
  taxable: boolean
  trackInventory: boolean
  /** Hidden on the storefront, kept in admin (#934). */
  hiddenOnStore: boolean
  /** Sells on pre-order once out of stock, while the product is on pre-order (default on). */
  preorderAllowed: boolean
  /** The variant's own pre-order limit as typed; blank uses the product's (or campaign's). */
  preorderLimit: string
  /** Shopify's "This is a physical product": off takes no shipping and never ships. */
  requiresShipping: boolean
  /**
   * Available to sell, as typed: on hand minus what orders hold, so below zero while pre-orders
   * wait for stock. Saved as the change from `stock`, never as a total (`stockWrite`).
   */
  quantity: string
  /** The counts this row was loaded with; none for a row that is not saved yet. */
  stock?: LoadedStock | undefined
  /** As typed, in `weightUnit`; saved as whole grams. */
  weight: string
  weightUnit: WeightUnit
  hsCode: string
  countryOfOrigin: string
  /** Blank uses the store rate. */
  gstRate: string
  /** One of the store's named boxes; null with dims set means a custom box, both null means the store default. */
  boxPresetId: string | null
  packageLengthCm: number | null
  packageWidthCm: number | null
  packageHeightCm: number | null
  /** The box above is the variant's own (#1517); false follows the product's Package. */
  boxOwn: boolean
  /** The variant's images in order, ids from the product gallery; the first is its main image. */
  mediaIds: string[]
}

export type MediaItem = { id: string; url: string; alt: string | null; contentType: string | null }

export type ProductFormState = {
  title: string
  description: RichTextValue | null
  status: ProductStatus
  vendor: string
  /** Shopify Standard Product Taxonomy category id; null when unset. `productType` stays a secondary, free-text field. */
  categoryId: string | null
  productType: string
  tags: string[]
  seoTitle: string
  seoDescription: string
  /** Search keywords, primary first; they steer Write with AI, the storefront never shows them. */
  seoKeywords: string[]
  /** Alternate product template; blank is the default. */
  templateSuffix: string
  handle: string
  /** Prices already carry tax; drives the "Tax included" choice on the form. */
  taxIncluded: boolean
  /** Highlights the product in the storefront's featured section. */
  featured: boolean
  /** HSN code and GST rate for the whole product, or per variant (#63). */
  tax: ProductTax
  /** `yyyy-mm-dd` bounds for the compare-at price; empty means no bound. */
  saleStartsAt: string
  saleEndsAt: string
  /** Every unit takes a serial number (Stock, Serial numbers). */
  trackSerials: boolean
  preorderEnabled: boolean
  /** `yyyy-mm-dd`; blank means "ships in N days" (or nothing) drives the ship date instead. */
  preorderShipDate: string
  /** Blank text field; parsed to an int or null. */
  preorderShipsInDays: string
  preorderLimit: string
  preorderButtonLabel: string
  /** Blank uses the store's default note. */
  preorderNote: string
  preorderPaymentMode: 'full' | 'fixed' | 'percentage'
  preorderDeposit: string
  preorderDepositPercent: string
  preorderHideFromCollectionsUntilLaunch: boolean
  /** Pre-order campaign the product sells under (Products › Pre-orders); null = its own settings. */
  preorderCampaignId: string | null
  /** In a campaign, the settings it keeps its own (`PREORDER_OWN_FIELDS`). */
  preorderOwn: string[]
  /** `yyyy-mm-ddThh:mm`, Asia/Kolkata as typed; blank means always on sale. */
  launchAt: string
  options: OptionRow[]
  variants: VariantRow[]
  /** Gallery in display order; the first item is the cover. */
  media: MediaItem[]
  /** Reason recorded against every quantity change in this save. */
  inventoryReason: InventoryReason
}

export const MAX_OPTIONS = 3

/**
 * A new row, copying the template's prices and shipping. Its box is the product's Package
 * (`productBox`), never the template's own box (#1517).
 */
export function emptyVariant(
  optionValues: string[],
  template?: VariantRow,
  productBox?: VariantBox,
): VariantRow {
  const box = productBox ?? template
  return {
    optionValues,
    price: template?.price ?? '',
    mrp: template?.mrp ?? '',
    cost: template?.cost ?? '',
    sku: '',
    barcode: '',
    taxable: template?.taxable ?? true,
    trackInventory: template?.trackInventory ?? true,
    hiddenOnStore: false,
    preorderAllowed: template?.preorderAllowed ?? true,
    preorderLimit: template?.preorderLimit ?? '',
    requiresShipping: template?.requiresShipping ?? true,
    quantity: '0',
    weight: template?.weight ?? '',
    weightUnit: template?.weightUnit ?? DEFAULT_WEIGHT_UNIT,
    hsCode: template?.hsCode ?? '',
    countryOfOrigin: template?.countryOfOrigin ?? '',
    gstRate: template?.gstRate ?? '',
    boxPresetId: box?.boxPresetId ?? null,
    packageLengthCm: box?.packageLengthCm ?? null,
    packageWidthCm: box?.packageWidthCm ?? null,
    packageHeightCm: box?.packageHeightCm ?? null,
    boxOwn: false,
    mediaIds: [],
  }
}

export function emptyForm(): ProductFormState {
  return {
    title: '',
    description: null,
    status: 'draft',
    vendor: '',
    categoryId: null,
    productType: '',
    tags: [],
    seoTitle: '',
    seoDescription: '',
    seoKeywords: [],
    templateSuffix: '',
    handle: '',
    taxIncluded: true,
    featured: false,
    tax: { hsCode: '', gstRate: '', perVariant: false },
    saleStartsAt: '',
    saleEndsAt: '',
    trackSerials: false,
    preorderEnabled: false,
    preorderShipDate: '',
    preorderShipsInDays: '',
    preorderLimit: '',
    preorderButtonLabel: 'Pre-order',
    preorderNote: '',
    preorderPaymentMode: 'full',
    preorderDeposit: '',
    preorderDepositPercent: '',
    preorderHideFromCollectionsUntilLaunch: false,
    preorderCampaignId: null,
    preorderOwn: [],
    launchAt: '',
    options: [],
    variants: [emptyVariant([])],
    media: [],
    inventoryReason: 'correction',
  }
}

export function fromProduct(p: LoadedProduct): ProductFormState {
  const variants = fromVariants(p)
  return {
    title: p.title,
    description: parseRichText(p.description),
    status: p.status,
    vendor: p.vendor ?? '',
    categoryId: p.categoryId ?? null,
    productType: p.productType ?? '',
    tags: p.tags,
    seoTitle: p.seoTitle ?? '',
    seoDescription: p.seoDescription ?? '',
    seoKeywords: p.seoKeywords,
    templateSuffix: p.templateSuffix ?? '',
    handle: p.handle,
    taxIncluded: p.taxIncluded,
    featured: p.featured,
    tax: liftTax(p, variants),
    saleStartsAt: toDateField(p.saleStartsAt),
    saleEndsAt: toDateField(p.saleEndsAt),
    trackSerials: p.trackSerials,
    preorderEnabled: p.preorderEnabled,
    preorderShipDate: toDateField(p.preorderShipDate),
    preorderShipsInDays: p.preorderShipsInDays == null ? '' : String(p.preorderShipsInDays),
    preorderLimit: p.preorderLimit == null ? '' : String(p.preorderLimit),
    preorderButtonLabel: p.preorderButtonLabel || 'Pre-order',
    preorderNote: p.preorderNote ?? '',
    preorderPaymentMode: p.preorderPaymentMode,
    preorderDeposit: rupees.toField(p.preorderDepositPaise),
    preorderDepositPercent:
      p.preorderDepositPercent == null ? '' : String(p.preorderDepositPercent),
    preorderHideFromCollectionsUntilLaunch: p.preorderHideFromCollectionsUntilLaunch,
    preorderCampaignId: p.preorderCampaignId ?? null,
    preorderOwn: p.preorderOwn ?? [],
    launchAt: toDateTimeField(p.launchAt),
    options: p.options.map((o) => ({
      id: o.id,
      name: o.name,
      values: o.values.map((v) => v.value),
    })),
    variants,
    media: p.images.map((i) => ({ id: i.id, url: i.url, alt: i.alt, contentType: i.contentType })),
    inventoryReason: 'correction',
  }
}

/** Variant rows of a loaded product. */
function fromVariants(p: LoadedProduct): VariantRow[] {
  // A product imported without variants (Shopify "historical" items) still needs one row,
  // or the editor has nothing to show and renders a blank page.
  return p.variants.length === 0
    ? [emptyVariant([])]
    : p.variants.map((v) => ({
        id: v.id,
        optionValues: v.optionValues,
        price: rupees.toField(v.pricePaise),
        mrp: rupees.toField(v.mrpPaise),
        cost: rupees.toField(v.costPaise),
        sku: v.sku ?? '',
        barcode: v.barcode ?? '',
        taxable: v.taxable,
        trackInventory: v.trackInventory,
        hiddenOnStore: v.hiddenOnStore,
        preorderAllowed: v.preorderAllowed,
        preorderLimit: v.preorderLimit == null ? '' : String(v.preorderLimit),
        requiresShipping: v.requiresShipping,
        quantity: String((v.onHand ?? 0) - (v.reserved ?? 0)),
        stock: {
          onHand: v.onHand ?? 0,
          held: v.reserved ?? 0,
          bundle: v.components.length > 0,
        },
        weight: fromGrams(v.weightGrams, v.weightUnit ?? DEFAULT_WEIGHT_UNIT),
        weightUnit: v.weightUnit ?? DEFAULT_WEIGHT_UNIT,
        hsCode: v.hsCode ?? '',
        countryOfOrigin: v.countryOfOrigin ?? '',
        gstRate: v.gstRatePercent == null ? '' : String(v.gstRatePercent),
        boxPresetId: v.boxPresetId ?? null,
        packageLengthCm: v.packageLengthCm ?? null,
        packageWidthCm: v.packageWidthCm ?? null,
        packageHeightCm: v.packageHeightCm ?? null,
        boxOwn: v.boxOwn ?? false,
        mediaIds: v.mediaIds,
      }))
}

/**
 * Comparable form snapshot. The editor reports an empty document where the
 * form starts at `null`, so an untouched description must not read as an edit. Nor must the
 * field order the database gives it back in after a save (the "Unsaved changes" bar stayed up).
 */
export function snapshot(form: ProductFormState): string {
  return JSON.stringify({
    ...form,
    description:
      form.description && !isRichTextEmpty(form.description)
        ? (JSON.parse(richTextKey(form.description)) as RichTextValue)
        : null,
  })
}

/** Units free to sell across rows, as typed. Below zero when orders hold more than there is. */
export function availableIn(rows: readonly VariantRow[]): number {
  return rows.reduce((sum, v) => sum + (v.trackInventory ? Number(v.quantity) || 0 : 0), 0)
}

/** Units one row has on hand with the typed count: what is free to sell plus what orders hold. */
export function onHandOf(row: VariantRow): number {
  return (intOrNull(row.quantity) ?? 0) + (row.stock?.held ?? 0)
}

/** Units on hand across rows, for the "these variants still have stock" confirmation. */
export function stockOf(rows: readonly VariantRow[]): number {
  return rows.reduce((sum, v) => sum + (v.trackInventory ? Math.max(0, onHandOf(v)) : 0), 0)
}

/**
 * What a save sends for one row's stock. A saved variant sends only the change the merchant made,
 * so units sold since the page loaded stay sold and an untouched (or emptied) count writes
 * nothing; a new one sends its first count. A bundle has no count of its own.
 */
function stockWrite(v: VariantRow): { onHand?: number; stockDelta?: number } {
  if (!v.trackInventory) return {}
  const typed = intOrNull(v.quantity)
  if (!v.id || !v.stock) return { onHand: typed ?? 0 }
  if (typed === null || v.stock.bundle) return {}
  const delta = typed - (v.stock.onHand - v.stock.held)
  return delta === 0 ? {} : { stockDelta: delta }
}

/** Timestamp to the `yyyy-mm-dd` a date input wants, in the browser's zone. */
function toDateField(value: Date | string | null): string {
  if (!value) return ''
  const d = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(d.getTime())) return ''
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

function fromDateField(value: string): Date | null {
  if (!value.trim()) return null
  const d = new Date(`${value}T00:00:00`)
  return Number.isNaN(d.getTime()) ? null : d
}

/** `yyyy-mm-ddThh:mm` for a `datetime-local` input, in the browser's zone (the admin runs in IST). */
function toDateTimeField(value: Date | string | null): string {
  if (!value) return ''
  const d = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(d.getTime())) return ''
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}

function fromDateTimeField(value: string): Date | null {
  if (!value.trim()) return null
  const d = new Date(value)
  return Number.isNaN(d.getTime()) ? null : d
}

const intOrNull = (text: string): number | null => {
  const n = Number(text)
  return text.trim() === '' || !Number.isInteger(n) ? null : n
}

export function toWrite(form: ProductFormState): ProductWrite {
  return {
    title: form.title.trim(),
    handle: form.handle.trim() || undefined,
    description: form.description && isRichTextEmpty(form.description) ? null : form.description,
    vendor: form.vendor.trim() || null,
    categoryId: form.categoryId,
    productType: form.productType.trim() || null,
    tags: form.tags,
    seoTitle: form.seoTitle.trim() || null,
    seoDescription: form.seoDescription.trim() || null,
    seoKeywords: form.seoKeywords,
    templateSuffix: form.templateSuffix || null,
    status: form.status,
    taxIncluded: form.taxIncluded,
    hsCode: form.tax.hsCode.trim() || null,
    gstRatePercent: form.tax.gstRate.trim() === '' ? null : Number(form.tax.gstRate),
    featured: form.featured,
    saleStartsAt: fromDateField(form.saleStartsAt),
    saleEndsAt: fromDateField(form.saleEndsAt),
    trackSerials: form.trackSerials,
    preorderEnabled: form.preorderEnabled,
    preorderShipDate: fromDateField(form.preorderShipDate),
    preorderShipsInDays: intOrNull(form.preorderShipsInDays),
    preorderLimit: intOrNull(form.preorderLimit),
    preorderButtonLabel: form.preorderButtonLabel.trim() || 'Pre-order',
    preorderNote: form.preorderNote.trim() || null,
    preorderPaymentMode: form.preorderPaymentMode,
    preorderDepositPaise: rupees.toPaise(form.preorderDeposit),
    preorderDepositPercent: intOrNull(form.preorderDepositPercent),
    preorderHideFromCollectionsUntilLaunch: form.preorderHideFromCollectionsUntilLaunch,
    preorderCampaignId: form.preorderCampaignId,
    preorderOwn: ownFields(form.preorderOwn),
    launchAt: fromDateTimeField(form.launchAt),
    inventoryReason: form.inventoryReason,
    mediaIds: form.media.map((m) => m.id),
    options: form.options.map((o) => ({
      id: o.id,
      name: o.name.trim(),
      values: o.values.map((value) => ({ value })),
    })),
    variants: form.variants.map((v) => ({
      id: v.id,
      optionValues: v.optionValues,
      // Blank lists the variant before its price is confirmed (#913): shown, never sold.
      pricePaise: rupees.toPaise(v.price),
      mrpPaise: rupees.toPaise(v.mrp),
      costPaise: rupees.toPaise(v.cost),
      sku: v.sku.trim() || null,
      barcode: v.barcode.trim() || null,
      taxable: v.taxable,
      trackInventory: v.trackInventory,
      hiddenOnStore: v.hiddenOnStore,
      preorderAllowed: v.preorderAllowed,
      // Blank clears the variant's own limit: it uses the product's (or campaign's) again.
      preorderLimit: intOrNull(v.preorderLimit),
      requiresShipping: v.requiresShipping,
      weightGrams: toGrams(v.weight, v.weightUnit),
      weightUnit: v.weightUnit,
      // One HSN and rate for the product unless "Different per variant" is on (#63): then a
      // variant's own value wins and a blank one uses the product's.
      hsCode: form.tax.perVariant ? v.hsCode.trim() || null : null,
      countryOfOrigin: v.countryOfOrigin.trim() || null,
      gstRatePercent: form.tax.perVariant && v.gstRate.trim() !== '' ? Number(v.gstRate) : null,
      boxPresetId: v.boxPresetId,
      packageLengthCm: v.packageLengthCm,
      packageWidthCm: v.packageWidthCm,
      packageHeightCm: v.packageHeightCm,
      boxOwn: v.boxOwn,
      ...stockWrite(v),
      mediaId: v.mediaIds[0] ?? null,
      mediaIds: v.mediaIds,
    })),
  }
}

/** Client-side checks that give an inline message before the round trip. */
export type FormErrors = {
  title?: string
  variants?: string
  /** Custom box with only some of its dimensions filled in. */
  package?: string
  preorderDeposit?: string
}

export function formErrors(copy: typeof productFormContent, form: ProductFormState): FormErrors {
  const errors: FormErrors = {}
  if (!form.title.trim()) errors.title = 'required'
  const empty = form.options.find((o) => !o.values.some((v) => v.trim()))
  if (empty)
    errors.variants = copy.errors.optionNeedsValue(empty.name.trim() || copy.errors.newOption)
  // A blank price is fine (#913: listed before pricing is confirmed); a typed one must read.
  const bad = form.variants.find((v) => v.price.trim() !== '' && rupees.toPaise(v.price) == null)
  if (bad && !errors.variants)
    errors.variants = copy.errors.priceInvalid(variantTitle(bad.optionValues))
  // A variant's own pre-order limit is a whole number of at least 1, or blank.
  const badLimit = form.variants.find((v) => !validVariantLimit(v.preorderLimit))
  if (badLimit && !errors.variants)
    errors.variants = copy.errors.variantLimitInvalid(variantTitle(badLimit.optionValues))
  const dims = form.variants.map((v) => [v.packageLengthCm, v.packageWidthCm, v.packageHeightCm])
  if (dims.some((d) => d.some((n) => n != null) && d.some((n) => n == null))) {
    errors.package = copy.shipping.packageIncomplete
  }
  // In a campaign the product's payment only counts when it keeps its own (#142).
  const ownPayment = form.preorderCampaignId
    ? form.preorderOwn.includes('payment')
    : form.preorderEnabled
  if (ownPayment) {
    if (form.preorderPaymentMode === 'fixed') {
      const deposit = rupees.toPaise(form.preorderDeposit)
      const lowestPrice = Math.min(
        ...form.variants.map((v) => rupees.toPaise(v.price) ?? Number.POSITIVE_INFINITY),
      )
      if (deposit == null) errors.preorderDeposit = copy.errors.depositMissing
      else if (Number.isFinite(lowestPrice) && deposit >= lowestPrice) {
        errors.preorderDeposit = copy.errors.depositTooHigh
      }
    }
    if (form.preorderPaymentMode === 'percentage') {
      const pct = Number(form.preorderDepositPercent)
      if (!Number.isInteger(pct) || pct < 1 || pct > 99) {
        errors.preorderDeposit = copy.errors.depositPercent
      }
    }
  }
  return errors
}

/** "Classic T-Shirt" + ["Red", "M"] -> "CLASSIC-T-SHIRT-RED-M", trimmed to a sane length. */
export function suggestSku(title: string, optionValues: string[]): string {
  const part = (s: string) =>
    s
      .normalize('NFKD')
      .replace(/[̀-ͯ]/g, '')
      .toUpperCase()
      .replace(/[^A-Z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
  const parts = [part(title), ...optionValues.map(part)].filter(Boolean)
  return parts.join('-').slice(0, 60)
}

/** Percent margin and profit for the pricing card; null when cost or price is missing. */
export function margin(price: string, cost: string): { pct: number; profitPaise: number } | null {
  const p = rupees.toPaise(price)
  const c = rupees.toPaise(cost)
  if (p == null || c == null || p === 0) return null
  return { pct: Math.round(((p - c) / p) * 1000) / 10, profitPaise: p - c }
}
