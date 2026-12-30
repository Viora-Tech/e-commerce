import {
  breadcrumbsContent,
  galleryForVariant,
  hasCopy,
  iconSvg,
  isIconName,
  mainProductContent,
  priceContent,
  quantityContent,
  safeHref,
  slideForVariant,
  specCells,
  specRows,
  specTable,
  swatchFile,
  swatchImages,
  valueUnavailable,
  variantImageUrls,
  whatsappHref,
} from '@commerce/blocks/plain-product'
import {
  formatMarketMinor,
  formatPresentment,
  formatStoreMoney,
  presentmentCompareAtMinor,
  presentmentMinor,
} from '@commerce/money'
import { deliveryEstimateHtml } from './delivery'
import type { PlainImage, PlainMainProductInput, PlainProduct, PlainVariant } from './types'

/**
 * SOURCE OF TRUTH KEYWORDS: plain MainProduct, product buy box without React
 * WHAT:  The product buy box (`ProductView`, the `MainProduct` section an imported theme's
 *        product page gets) written as one HTML string: breadcrumbs, gallery, title, stars,
 *        price, UPI offer, variant picker, stock bar, buy buttons, dispatch line, spec grid,
 *        trust badges, panels. Same elements and classes as the React server render, so the
 *        theme's `section-product.css` styles it the same; without React's text separators
 *        (`<!-- -->`) and Tailwind utility classes, and with the hover lens left out.
 *        The parts that change with the picked variant sit in `<div class="wc-part">` boxes
 *        (`display: contents`), and each other variant's differing parts ride along as JSON
 *        (`data-wc-product`) for the island (`island.ts`) to swap in.
 * WHY:   Every imported product page was React only because of this section (`own-section`).
 *        The Rust storefront has the same writer (`src/pages/render/main_product/html.rs`),
 *        byte for byte (`tools/page_parity/gen_main_product.ts`).
 * WHERE: `plain-html/render.ts` (product pages, behind `STOREFRONT_PLAIN_MORE=1`).
 */

const ui = mainProductContent.ui

/** React's text and attribute escaping. */
export const esc = (v: string) =>
  v
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#x27;')

const icon = (name: Parameters<typeof iconSvg>[0], size: number) => iconSvg(name, size)

type Ctx = {
  input: PlainMainProductInput
  /** `useFormatPaise`: in the market's currency (one unit of `variantId`), else the store's. */
  money: (paise: number, variantId?: string) => string
  pageUrl: string
}

function defaultVariant(product: PlainProduct): PlainVariant | undefined {
  return product.variants.find((v) => v.purchasable) ?? product.variants[0]
}

/** `variantOnPreorder`: pre-order on, the variant allows it and it is out of stock. */
function onPreorder(c: Ctx, v: PlainVariant | undefined): boolean {
  if (!c.input.preorder) return false
  return !v || (v.preorder && v.available <= 0)
}

/** `quantityCap`: the stock, or on a pre-order with a limit the stock plus the room left. */
function quantityCap(v: PlainVariant | undefined, preorder: boolean): number | undefined {
  if (!v) return undefined
  if (preorder) {
    return v.preorderRoom == null ? undefined : Math.max(1, v.available + v.preorderRoom)
  }
  return v.available > 0 && v.available < 999 ? v.available : undefined
}

// ---- Breadcrumbs (`Breadcrumbs`) ----

function breadcrumbs(p: PlainProduct): string {
  const trail: { label: string; href?: string }[] = [
    { label: breadcrumbsContent.home, href: '/' },
    ...(p.collection
      ? [{ label: p.collection.title, href: p.collection.url }]
      : p.productType
        ? [{ label: p.productType }]
        : []),
    { label: p.title },
  ]
  const items = trail.map((item, i) => {
    const last = i === trail.length - 1
    const sep = i > 0 ? '<span class="breadcrumbs__separator" aria-hidden="true"></span>' : ''
    const inner =
      last || !item.href
        ? `<span class="breadcrumbs__current"${last ? ' aria-current="page"' : ''}>${esc(item.label)}</span>`
        : `<a href="${esc(item.href)}" class="breadcrumbs__link">${esc(item.label)}</a>`
    return `<li class="breadcrumbs__item">${sep}${inner}</li>`
  })
  return `<nav class="breadcrumbs" aria-label="${esc(breadcrumbsContent.label)}"><ol class="breadcrumbs__list">${items.join('')}</ol></nav>`
}

// ---- Pictures (`Picture`) ----

const widthsOf = (variants: Record<string, unknown>) =>
  Object.keys(variants)
    .map(Number)
    .filter((w) => Number.isFinite(w))
    .sort((a, b) => a - b)

function srcSet(
  img: PlainImage,
  format: 'avif' | 'webp',
  original: { url: string; width: number } | null,
) {
  const variants = img.variants ?? {}
  const entries: string[] = []
  for (const w of widthsOf(variants)) {
    const entry = variants[String(w)]
    if (entry) entries.push(`${entry[format]} ${w}w`)
  }
  if (original) entries.push(`${original.url} ${original.width}w`)
  return entries.join(', ')
}

type PictureOpts = {
  alt: string
  className?: string
  style?: string
  width: number
  height: number
  fill?: boolean
  loading: 'lazy' | 'eager'
  high?: boolean
  sizes: string
}

/** `<Picture placeholder={false}>`: AVIF and WebP widths when the media has them, else the file. */
function picture(img: PlainImage, o: PictureOpts): string {
  const variants = img.variants
  const has = Boolean(variants) && Object.keys(variants ?? {}).length > 0
  const widths = has ? widthsOf(variants ?? {}) : []
  const widest = widths.at(-1)
  const original =
    has && img.width && img.width > (widest ?? 0) ? { url: img.url, width: img.width } : null
  const fallbackWebp = widest !== undefined ? variants?.[String(widest)]?.webp : undefined
  const src = !has ? img.url : original ? img.url : (fallbackWebp ?? img.url)
  const tag = `<img${o.className ? ` class="${esc(o.className)}"` : ''}${o.style ? ` style="${esc(o.style)}"` : ''} src="${esc(src)}" alt="${esc(o.alt)}" width="${o.width}" height="${o.height}" loading="${o.loading}"${o.high ? ' fetchpriority="high"' : ''} sizes="${esc(o.sizes)}"/>`
  if (!has) return tag
  return `<picture${o.fill ? ' style="display:contents"' : ''}><source type="image/avif" srcset="${esc(srcSet(img, 'avif', original))}" sizes="${esc(o.sizes)}"/><source type="image/webp" srcset="${esc(srcSet(img, 'webp', original))}" sizes="${esc(o.sizes)}"/>${tag}</picture>`
}

// ---- Gallery (`ProductGallery`, rail layout, and its lightbox) ----

const STAGE_SIZES = '(min-width: 990px) 50vw, 100vw'
const LIGHTBOX_SIZES = '(min-width: 990px) 100vw, 200vw'
const gui = ui.gallery

const thumbSrc = (img: PlainImage) => img.variants?.['320']?.webp ?? img.url
/** `isVideo` / `videoSrc`: a video plays its smaller copy once the worker made it. */
const isVideo = (img: PlainImage) => img.contentType?.startsWith('video/') ?? false
const videoSrc = (img: PlainImage) => img.compactUrl || img.url

function gallery(images: PlainImage[], title: string, slide: number): string {
  if (images.length === 0) {
    return `<div class="product-gallery product-gallery--placeholder"><div class="product-gallery__main">${PLACEHOLDER}</div></div>`
  }
  const many = images.length > 1
  const slides = images.map((img, i) => {
    const on = i === slide
    // A video plays in place (no zoom); React writes its boolean attributes as `=""`.
    if (isVideo(img)) {
      return `<div class="product-gallery__slide${on ? ' is-active' : ''}" aria-hidden="${on ? 'false' : 'true'}"><video src="${esc(videoSrc(img))}" controls="" muted="" playsInline="" preload="${i === 0 ? 'metadata' : 'none'}" aria-label="${esc(img.alt || title)}"></video></div>`
    }
    const pic = picture(img, {
      alt: img.alt || title,
      width: 1200,
      height: 1200,
      fill: true,
      style: img.width ? `--photo-width:${img.width}px` : undefined,
      loading: on ? 'eager' : 'lazy',
      high: on,
      sizes: STAGE_SIZES,
    } as PictureOpts)
    return `<div class="product-gallery__slide${on ? ' is-active' : ''}" aria-hidden="${on ? 'false' : 'true'}"><button type="button" class="product-gallery__zoom" aria-label="${esc(gui.zoom)}" tabindex="${on ? '0' : '-1'}" data-wc-zoom="${i}">${pic}</button></div>`
  })
  const nav = many
    ? `<button type="button" class="product-gallery__nav product-gallery__nav--prev" aria-label="${esc(gui.previous)}" data-wc-step="-1">${icon('arrow', 18)}</button><button type="button" class="product-gallery__nav product-gallery__nav--next" aria-label="${esc(gui.next)}" data-wc-step="1">${icon('arrow', 18)}</button>`
    : ''
  const thumbs = many
    ? `<div class="product-gallery__rail"><div class="product-gallery__thumbs">${images
        .map(
          (img, i) =>
            `<button type="button" class="product-gallery__thumb${i === slide ? ' is-active' : ''}" aria-label="${esc(gui.viewMedia(i + 1))}" aria-current="${i === slide ? 'true' : 'false'}" data-wc-slide="${i}">${isVideo(img) ? `<video src="${esc(videoSrc(img))}" muted="" playsInline="" preload="metadata"></video>` : `<img src="${esc(thumbSrc(img))}" alt="" width="80" height="80" loading="lazy"/>`}</button>`,
        )
        .join('')}</div></div>`
    : ''
  const dots = many
    ? `<div class="product-gallery__dots">${images
        .map(
          (_, i) =>
            `<button type="button" class="product-gallery__dot${i === slide ? ' is-active' : ''}" aria-label="${esc(gui.viewMedia(i + 1))}" data-wc-slide="${i}"></button>`,
        )
        .join('')}</div>`
    : ''
  // The lightbox steps through the pictures only (videos already play in place).
  const pictures = images.filter((img) => !isVideo(img))
  const lightboxNav = (dir: 'prev' | 'next') =>
    pictures.length > 1
      ? `<button type="button" class="product-gallery__lightbox-nav product-gallery__lightbox-nav--${dir}" aria-label="${esc(dir === 'prev' ? gui.previous : gui.next)}" data-wc-lightbox-step="${dir === 'prev' ? '-1' : '1'}">${icon('arrow', 20)}</button>`
      : ''
  const lightbox = `<dialog class="product-gallery__lightbox" aria-label="${esc(gui.lightbox)}"><button type="button" class="product-gallery__lightbox-close" aria-label="${esc(ui.close)}" data-wc-lightbox-close>${icon('close', 16)}</button>${lightboxNav('prev')}<div class="product-gallery__lightbox-stage">${pictures
    .map((img) =>
      picture(img, {
        alt: img.alt || title,
        className: 'product-gallery__lightbox-image',
        width: 1600,
        height: 1600,
        loading: 'lazy',
        sizes: LIGHTBOX_SIZES,
      }),
    )
    .join('')}</div>${lightboxNav('next')}</dialog>`
  return `<div class="product-gallery"><div class="product-gallery__stage"><div class="product-gallery__main" data-direction="forward">${slides.join('')}</div>${nav}</div>${thumbs}${dots}${lightbox}</div>`
}

/** `ProductImagePlaceholder`. */
const PLACEHOLDER =
  '<svg viewBox="0 0 48 48" fill="none" aria-hidden="true" class="product-image-placeholder"><path d="M10 16h28l-2.2 22.4A3 3 0 0 1 32.8 41H15.2a3 3 0 0 1-3-2.6L10 16Z" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"></path><path d="M18 20v-6a6 6 0 0 1 12 0v6" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"></path></svg>'

// ---- Title block ----

function rating(value: number, count: number, invite: boolean): string {
  if (value <= 0 && !invite) return ''
  const star = icon('star', 16)
  if (value <= 0) {
    return `<a class="product-info__rating product-info__rating--invite" href="#reviews"><span class="product-info__rating-empty" aria-hidden="true">${star.repeat(5)}</span><span class="product-info__rating-invite">${esc(ui.ratingInvite)}</span></a>`
  }
  const filled = Math.round(value)
  const stars = [1, 2, 3, 4, 5]
    .map(
      (n) => `<span${n > filled ? ' class="product-info__rating-star--empty"' : ''}>${star}</span>`,
    )
    .join('')
  return `<div class="product-info__rating"><span class="product-info__rating-stars" role="img" aria-label="${esc(ui.ratingLabel(value.toFixed(1)))}">${stars}</span><span class="product-info__rating-value">${value.toFixed(1)}</span>${count > 0 ? `<span>${esc(ui.reviews(count))}</span>` : ''}</div>`
}

/** `Price`: rupees, or in a market its fixed or converted price and compare-at price. */
function price(c: Ctx, v: PlainVariant): string {
  if (v.pricePaise == null) {
    return `<div class="price"><span class="price__current">${esc(priceContent.comingSoon)}</span></div>`
  }
  const p = v.pricePaise
  const pricing = c.input.pricing
  const current = `<span class="price__current">${esc(c.money(p, v.id))}</span>`
  // In a market the catalog decides the compare-at price; the saving is the gap of the two
  // prices as shown.
  if (pricing) {
    const compare = presentmentCompareAtMinor(v.mrpPaise, p, pricing, v.id)
    if (compare === null) return `<div class="price">${current}</div>`
    const shown = presentmentMinor(p, pricing, v.id)
    const save = c.input.settings.showSaving
      ? `<span class="price__save">${esc(priceContent.save(formatMarketMinor(compare - shown, pricing)))}</span>`
      : ''
    const pct = Math.round((1 - shown / compare) * 100)
    return `<div class="price price--on-sale">${current}<span class="price__compare"><s>${esc(formatMarketMinor(compare, pricing))}</s></span>${save}<span class="badge badge--sale price__badge">${esc(`−${pct}%`)}</span></div>`
  }
  const onSale = v.mrpPaise != null && v.mrpPaise > p
  if (!onSale) return `<div class="price">${current}</div>`
  const mrp = v.mrpPaise ?? 0
  const save = c.input.settings.showSaving
    ? `<span class="price__save">${esc(priceContent.save(c.money(mrp - p)))}</span>`
    : ''
  const pct = Math.round((1 - p / (mrp ?? p)) * 100)
  // Preferences > Sale prices: the lowest price in the last 30 days, rupee prices only.
  const lowest =
    v.lowest30dPaise != null
      ? `<span class="price__lowest">${esc(priceContent.lowest30Days(c.money(v.lowest30dPaise)))}</span>`
      : ''
  return `<div class="price price--on-sale">${current}<span class="price__compare"><s>${esc(c.money(mrp))}</s></span>${save}<span class="badge badge--sale price__badge">${esc(`−${pct}%`)}</span>${lowest}</div>`
}

// ---- UPI offer (`ProductPaymentSignals`) ----

const roundHalfUp = (n: number): number => Math.sign(n) * Math.round(Math.abs(n)) || 0

/** `upiPricePaise`: what checkout charges after the store's UPI discount. */
export function upiPricePaise(
  pricePaise: number,
  d: { type: 'fixed' | 'percent'; value: number },
): number {
  const off =
    d.type === 'fixed'
      ? d.value
      : d.value < 0
        ? roundHalfUp((pricePaise * d.value) / 10_000 / 100) * 100
        : roundHalfUp((pricePaise * d.value) / 10_000)
  return Math.max(0, pricePaise + off)
}

function paymentSignals(c: Ctx, pricePaise: number): string {
  const s = c.input.settings
  const d = c.input.upiDiscount
  const storeDiscount = d && d.value < 0 ? d : null
  if (!storeDiscount && s.upiPercent > 0) return ''
  const upiPaise = s.showUpiPrice && storeDiscount ? upiPricePaise(pricePaise, storeDiscount) : null
  const inline = upiPaise !== null && pricePaise > 0 && upiPaise < pricePaise
  const support = s.offerSupportLabel ? safeHref(s.offerSupportUrl) : null
  const hasPanel = Boolean(hasCopy(s.offerBody) || support)
  const shown = inline
    ? `<span class="offer-note__price">${esc(c.money(upiPaise ?? pricePaise))}</span> ${esc(ui.upiPrice)}`
    : esc(s.paymentNote)
  const iconHtml = `<span class="offer-note__icon">${icon('payment', 18)}</span>`
  const inner = hasPanel
    ? `<button type="button" class="offer-note__button" aria-haspopup="dialog" data-wc-dialog-open>${iconHtml}<span class="offer-note__text">${shown}</span><span class="offer-note__more">${esc(ui.offerHow)}</span></button><dialog class="offer-modal" aria-label="${esc(s.offerHeading || ui.offerHow)}"><div class="offer-modal__panel"><div class="offer-modal__head"><h2 class="offer-modal__heading">${esc(s.offerHeading || s.paymentNote)}</h2><button type="button" class="offer-modal__close" aria-label="${esc(ui.close)}" data-wc-dialog-close>${icon('close', 20)}</button></div><div class="offer-modal__body">${s.offerBody ? `<div class="offer-modal__steps rte">${s.offerBody}</div>` : ''}${support ? `<a class="offer-modal__support" href="${esc(support)}" target="_blank" rel="noopener">${esc(s.offerSupportLabel)}${icon('arrow', 14)}</a>` : ''}</div></div></dialog>`
    : `<p class="offer-note__static">${iconHtml}<span class="offer-note__text">${shown}</span></p>`
  return `<div class="payment-signals"><div class="offer-note${inline ? ' offer-note--inline' : ''}">${inner}</div></div>`
}

// ---- Variant picker (`ProductVariantPicker`) ----

function picker(p: PlainProduct, v: PlainVariant | undefined): string {
  if (p.options.length === 0 || p.variants.length < 2) return ''
  // The helpers read only what these shapes carry.
  const detail = p as unknown as Parameters<typeof valueUnavailable>[0]
  const selected = new Set(v?.optionValueIds ?? [])
  const sets = p.options.map((o) => {
    const swatches = swatchImages(detail, o)
    const values = o.values.map((val) => {
      const unavailable = valueUnavailable(detail, o, selected, val.id)
      const inputId = `variant-${o.id}-${val.id}`
      const image = swatches?.get(val.id)
      const body = image
        ? `<span class="variant-picker__swatch-circle" style="background-image:url(${esc(JSON.stringify(swatchFile(detail, image)))})" aria-hidden="true"></span><span class="visually-hidden">${esc(val.value)}</span>`
        : `<span>${esc(val.value)}</span>`
      return `<input type="radio" id="${esc(inputId)}" class="visually-hidden variant-picker__radio" name="${esc(o.id)}" value="${esc(val.id)}"${selected.has(val.id) ? ' checked=""' : ''}/><label for="${esc(inputId)}" class="variant-picker__pill${image ? ' variant-picker__swatch' : ''}${unavailable ? ' is-unavailable' : ''}">${body}${unavailable ? `<span class="visually-hidden"> — ${esc(ui.soldOut)}</span>` : ''}</label>`
    })
    const current = o.values.find((x) => selected.has(x.id))?.value
    return `<fieldset class="variant-picker__option"><legend class="variant-picker__option-header"><span class="variant-picker__option-name">${esc(o.name)}</span><span class="variant-picker__option-value">${current === undefined ? '' : esc(current)}</span></legend><div class="variant-picker__values${swatches ? ' variant-picker__values--swatch' : ''}">${values.join('')}</div></fieldset>`
  })
  return `<div class="variant-picker">${sets.join('')}</div>`
}

// ---- Stock bar (`ProductStockBar`) ----

function stockBar(v: PlainVariant, threshold: number): string {
  if (!v.purchasable || v.available <= 0) return ''
  const limit = Math.max(1, threshold)
  if (v.available > limit) {
    return `<p class="stock-status"><span class="status-chip status-chip--in"><span class="status-chip__dot" aria-hidden="true"></span>${esc(ui.inStock)}</span></p>`
  }
  const pct = Math.min(100, Math.max(6, Math.floor((v.available * 100) / limit)))
  const template = v.available <= Math.min(ui.urgentUnits, limit) ? ui.stockLeft : ui.stockCount
  const [before = '', after = ''] = template.split('{count}')
  return `<div class="stock-bar${pct <= 25 ? ' is-critical' : ''}"><p class="stock-bar__label text-small" role="status">${esc(before)}<span class="stock-bar__count">${v.available}</span>${esc(after)}</p><div class="stock-bar__track" aria-hidden="true"><span class="stock-bar__fill" style="--stock-pct:${pct}%"></span></div></div>`
}

// ---- Buy buttons (`ProductBuyButtons`; a pre-order outside a campaign) ----

function buyButtons(
  c: Ctx,
  p: PlainProduct,
  v: PlainVariant | undefined,
  stockBarShown: boolean,
): string {
  const s = c.input.settings
  const launch = c.input.launch
  const pre = onPreorder(c, v) ? c.input.preorder : null
  const solid = s.addToCartStyle === 'solid'
  const unpriced = v != null && v.pricePaise == null
  // The shopper's market sells from a catalog that leaves this product out.
  const notSoldHere = c.input.notSoldHere
  const buyLabel = notSoldHere
    ? ui.notSoldHere
    : launch
      ? ui.launchingIn(launch.countdown)
      : unpriced
        ? ui.priceComingSoon
        : !v?.purchasable
          ? ui.soldOut
          : pre
            ? pre.buttonLabel
            : ui.addToCart
  const soldOut = !notSoldHere && Boolean(v) && !v?.purchasable && !pre && !launch && !unpriced
  const allSoldOut = soldOut && p.variants.every((x) => !x.purchasable)
  // The store's pre-order note says it all under the button; "Available for pre-order" stands
  // in only when there is none.
  const note = pre && !launch ? pre.note : null
  const availability = pre
    ? note
      ? ''
      : ui.availablePreorder
    : !v || v.available <= 0
      ? ''
      : stockBarShown
        ? ''
        : v.available > 5
          ? ui.inStockShips
          : ui.onlyLeft(v.available)
  const lowStock = !pre && !stockBarShown && (v?.available ?? 0) > 0 && (v?.available ?? 0) <= 5
  const sellable = Boolean(v?.purchasable) && !launch && !unpriced
  // A pre-order gets the quantity but not Buy it now.
  const buyable = sellable && !pre
  const updates = pre && s.showPreorderLink ? safeHref(s.preorderLinkUrl) : null
  // A pre-order campaign's colours (#144): the React box's Tailwind classes and CSS variables,
  // their rules in `MAIN_PRODUCT_CSS`.
  const colours = pre?.colours ?? null
  const buttonVars = [
    colours?.buttonBackground ? `--preorder-button-bg:${colours.buttonBackground}` : '',
    colours?.buttonText ? `--preorder-button-text:${colours.buttonText}` : '',
  ].filter(Boolean)
  const buttonClass = [
    colours?.buttonBackground ? 'bg-(--preorder-button-bg) border-(--preorder-button-bg)' : '',
    colours?.buttonText ? 'text-(--preorder-button-text)' : '',
  ].filter(Boolean)
  const badgeVars = [
    colours?.badgeBackground ? `--preorder-badge-bg:${colours.badgeBackground}` : '',
    colours?.badgeText ? `--preorder-badge-text:${colours.badgeText}` : '',
  ].filter(Boolean)
  const badgeClass = [
    colours?.badgeBackground ? 'bg-(--preorder-badge-bg)' : '',
    colours?.badgeText ? 'text-(--preorder-badge-text)' : '',
  ].filter(Boolean)
  let body: string
  if (notSoldHere) {
    body = `<div class="product-notify" data-buy-buttons="true"><div class="product-notify__head"><p class="product-notify__heading h4">${esc(ui.notSoldHereHeading)}</p><p class="product-notify__text text-body">${esc(ui.notSoldHereText)}</p></div></div>`
  } else if (soldOut) {
    body = `<div class="product-notify product-notify--sold-out" data-buy-buttons="true"><div class="product-notify__head"><span class="status-chip status-chip--out"><span class="status-chip__dot" aria-hidden="true"></span>${esc(ui.soldOut)}</span><p class="product-notify__heading h4">${esc(ui.soldOutHeading)}</p><p class="product-notify__text text-body">${esc(allSoldOut ? ui.soldOutAll : ui.soldOutOne)}</p></div></div>`
  } else {
    const max = quantityCap(v, Boolean(pre))
    const quantity = sellable
      ? `<div class="quantity-input buy-buttons__quantity wc-stepper" data-wc-quantity><button type="button" class="quantity-input__button" aria-label="${esc(quantityContent.decrease)}" disabled="" data-wc-step-qty="-1">${icon('minus', 16)}</button><input class="quantity-input__field" type="number" inputmode="numeric" aria-label="${esc(quantityContent.label)}" min="1"${max !== undefined ? ` max="${max}"` : ''} value="1"/><button type="button" class="quantity-input__button" aria-label="${esc(quantityContent.increase)}"${max !== undefined && 1 >= max ? ' disabled=""' : ''} data-wc-step-qty="1">${icon('plus', 16)}</button></div>`
      : ''
    const disabled = !v?.purchasable || unpriced || Boolean(launch)
    body = `<div class="buy-buttons" data-buy-buttons="true"><div class="buy-buttons__row">${quantity}<button type="button" class="btn ${buyable && !solid ? 'btn--secondary' : 'btn--primary'} buy-buttons__submit${pre ? ' buy-buttons__submit--preorder' : ''}${buttonClass.length > 0 ? ` ${buttonClass.join(' ')}` : ''}"${buttonVars.length > 0 ? ` style="${esc(buttonVars.join(';'))}"` : ''}${disabled ? ' disabled=""' : ''} data-wc-add>${solid ? icon('cart', 18) : ''}<span class="btn__label">${esc(buyLabel)}</span></button></div>${buyable ? `<button type="button" class="btn ${solid ? 'btn--secondary' : 'btn--primary'} buy-buttons__buy-now" data-wc-buy-now><span class="btn__label">${esc(ui.buyNow)}</span></button>` : ''}</div>`
  }
  // A drop not out yet: when it launches above the button (the countdown is on the button).
  const launchLine = launch
    ? `<p class="product-info__launch text-small product-info__launch--animate" aria-live="polite">${esc(ui.launches)}<!-- --> <!-- -->${esc(launch.when)}</p>`
    : ''
  // A campaign's badge and pre-order price, the pre-order's ship date and deposit above the
  // buttons, its note and updates link below.
  const terms = pre
    ? [
        pre.badgeText
          ? `<span class="status-chip product-info__preorder-badge${badgeClass.length > 0 ? ` ${badgeClass.join(' ')}` : ''}"${badgeVars.length > 0 ? ` style="${esc(badgeVars.join(';'))}"` : ''}>${esc(pre.badgeText)}</span>`
          : '',
        pre.pricePaise != null
          ? `<p class="product-info__preorder-price text-small">${esc(ui.preorderPrice(c.money(pre.pricePaise)))}</p>`
          : '',
        pre.shipDate
          ? `<p class="product-info__preorder-ship text-small">${esc(ui.expectedToShip)}<!-- --> <!-- -->${esc(pre.shipDate)}</p>`
          : '',
        pre.deposit
          ? `<p class="product-info__preorder-deposit text-small">${esc(ui.deposit(c.money(pre.deposit.payNowPaise), c.money(pre.deposit.payLaterPaise)))}</p>`
          : '',
        pre.deposit && pre.nonRefundableDays
          ? `<p class="product-info__preorder-deposit text-small">${esc(ui.nonRefundable(pre.nonRefundableDays))}</p>`
          : '',
      ].join('')
    : ''
  const noteHtml = note ? `<p class="product-info__preorder-note text-small">${esc(note)}</p>` : ''
  const avail =
    !launch && v && availability
      ? `<p class="buy-buttons__availability text-small${lowStock ? ' buy-buttons__availability--low' : ''}">${esc(availability)}</p>`
      : ''
  const link = updates
    ? `<a href="${esc(updates)}" class="product-info__preorder-link text-small">${esc(ui.preorderUpdates)}${icon('arrow', 14)}</a>`
    : ''
  return `<div class="product-info__buy">${launchLine}${terms}${body}${noteHtml}${avail}${link}</div>`
}

// ---- Under the buttons ----

function noteLine(iconName: 'delivery' | 'shield', text: string, className?: string): string {
  if (!hasCopy(text)) return ''
  return `<div class="delivery-estimate${className ? ` ${className}` : ''}"><span class="delivery-estimate__icon">${icon(iconName, 20)}</span><div class="delivery-estimate__text">${esc(text)}</div></div>`
}

function specGrid(fields: PlainProduct['fields'], spec: string): string {
  const cells = specCells(fields, spec)
  if (cells.length === 0) return ''
  return `<div class="spec-grid">${cells
    .map(
      (cell) =>
        `${cell.group ? `<p class="spec-grid__group">${esc(cell.group)}</p>` : ''}<div class="spec-grid__item">${isIconName(cell.icon) ? `<span class="spec-grid__icon">${icon(cell.icon, 20)}</span>` : ''}<span class="spec-grid__text"><span class="spec-grid__label">${esc(cell.label)}</span><span class="spec-grid__value">${esc(cell.value)}</span></span></div>`,
    )
    .join('')}</div>`
}

const DISPATCH_WORDS = /dispatch|ships/i

function trustBadges(c: Ctx, noDispatch: boolean, wa: string | null): string {
  const s = c.input.settings
  const visible = s.trustBadges.filter(
    (b) => hasCopy(b.label) && !(noDispatch && DISPATCH_WORDS.test(b.label)),
  )
  if (visible.length === 0 && !wa) return ''
  const items = visible.map(
    (b) =>
      `<div class="trust-badges__item"><span class="trust-badges__icon">${icon(isIconName(b.icon) ? b.icon : 'check', 20)}</span><span class="trust-badges__label">${esc(b.label)}</span></div>`,
  )
  const ask = wa
    ? `<a class="trust-badges__item trust-badges__item--ask" href="${esc(wa)}" target="_blank" rel="noopener"><span class="trust-badges__icon">${icon('whatsapp', 20)}</span><span class="trust-badges__label">${esc(s.trustWhatsappLabel)}</span>${icon('arrow', 14)}</a>`
    : ''
  return `<div class="trust-badges${s.trustBadgesLayout === 'grid' ? ' trust-badges--grid' : ''}">${items.join('')}${ask}</div>`
}

const SHEET_OMITS = ['dimensions', 'weight']

function accordions(c: Ctx, fields: PlainProduct['fields']): string {
  const s = c.input.settings
  const items = s.showAccordions ? s.accordions : []
  const panels = s.showPolicyPanels ? c.input.policyPanels : []
  type Body = { rows: ReturnType<typeof specRows> } | { html: string }
  const bodyOf = (a: (typeof items)[number]): Body | null => {
    const field = a.metafieldKey ? fields[a.metafieldKey] : undefined
    if (a.metafieldKey === 'specification') {
      if (field?.text.includes(':')) return { rows: specRows(field.text) }
      const sheet = specTable(fields, s.specRows, SHEET_OMITS)
      if (sheet.length > 0) return { rows: sheet }
    }
    if (field) return { html: field.html }
    return hasCopy(a.body) ? { html: a.body } : null
  }
  const shown = items.flatMap((a) => {
    const body = hasCopy(a.title) ? bodyOf(a) : null
    return body ? [{ title: a.title, body }] : []
  })
  const written = shown.map((a) => a.title.toLowerCase())
  const policies = panels.filter(
    (p) => !written.some((t) => t.includes(p.title.split(' ')[0]?.toLowerCase() ?? '')),
  )
  if (shown.length === 0 && policies.length === 0) return ''
  const summary = (title: string) =>
    `<summary class="product-accordion__summary"><span class="product-accordion__title">${esc(title)}</span><span class="product-accordion__toggle" aria-hidden="true"></span></summary>`
  return [
    ...shown.map((a) => {
      const body =
        'rows' in a.body
          ? `<div class="product-accordion__body rte"><dl class="spec-table__list spec-table__list--rows">${a.body.rows
              .map(
                (r) =>
                  `<div class="spec-table__row">${r.label ? `<dt class="spec-table__label">${esc(r.label)}</dt>` : ''}<dd class="spec-table__value">${esc(r.value)}${r.sub ? `<span class="spec-table__note">${esc(r.sub)}</span>` : ''}</dd></div>`,
              )
              .join('')}</dl></div>`
          : a.body.html
            ? `<div class="product-accordion__body rte">${a.body.html}</div>`
            : ''
      return `<details class="product-accordion">${summary(a.title)}${body}</details>`
    }),
    ...policies.map(
      (p) =>
        `<details class="product-accordion">${summary(p.title)}<div class="product-accordion__body rte"><p>${esc(p.text)}</p><p><a href="${esc(p.href)}" class="link">${esc(p.linkLabel)}</a></p></div></details>`,
    ),
  ].join('')
}

const variantImageUrlsOf = (v: PlainVariant) => variantImageUrls(v as never)

// ---- The section ----

/** Extra HTML drawn inside the box by the page's apps (Quantity breaks, EMI). */
export type PlainSlots = {
  /** Under the price, for a variant's price (EMI offers). */
  underPrice?: ((v: PlainVariant) => string) | undefined
  /** Right above the buy buttons (Quantity breaks cards). */
  aboveBuy?: string | undefined
}

const part = (name: string, html: string) =>
  `<div class="wc-part" data-wc-part="${name}">${html}</div>`

/** The parts of the box that follow the picked variant, by name. */
function variantParts(
  c: Ctx,
  v: PlainVariant | undefined,
  slots: PlainSlots,
): Record<string, string> {
  const { product: p, settings: s } = c.input
  const launching = c.input.launch != null
  const pre = onPreorder(c, v)
  // A pre-order, a drop not out yet or a sold-out variant cannot be dispatched.
  const noDispatch = pre || launching || !v?.purchasable
  const stockShown = s.showStockBar && !launching && Boolean(v)
  const wa = whatsappHref(s.whatsappNumber, s.whatsappMessage, p.title, c.pageUrl)
  const images = galleryForVariant(p.images as never, v as never) as unknown as PlainImage[]
  const slide = slideForVariant(images as never, v as never)
  const under = v && v.pricePaise != null && slots.underPrice ? slots.underPrice(v) : ''
  return {
    gallery: gallery(images, p.title, slide),
    price: v
      ? `<div class="product-info__price product-info__price--large">${price(c, v)}${s.showTaxNote ? `<p class="product-info__tax-note">${esc(ui.inclusiveOfTaxes)}</p>` : ''}${under ? `<div class="product-info__under-price">${under}</div>` : ''}</div>`
      : '',
    signals:
      s.showPaymentSignals &&
      !launching &&
      v?.purchasable &&
      v.pricePaise != null &&
      hasCopy(s.paymentNote)
        ? paymentSignals(c, v.pricePaise)
        : '',
    picker: picker(p, v),
    stock: stockShown && v ? stockBar(v, s.stockThreshold) : '',
    above: noDispatch || c.input.notSoldHere ? '' : (slots.aboveBuy ?? ''),
    buy: buyButtons(c, p, v, stockShown),
    // The dispatch line, then the PIN code delivery check (`belowBuy`'s `DeliveryEstimateWidget`).
    after: noDispatch
      ? ''
      : `${s.showDispatchLine ? noteLine('delivery', s.deliveryText) : ''}${s.showDeliveryEstimate ? deliveryEstimateHtml() : ''}`,
    trust: s.showTrustBadges ? trustBadges(c, noDispatch, wa) : '',
    // With pre-order on, the title's badge and the returns line follow the variant too.
    ...(c.input.preorder
      ? {
          title: titleHtml(c, v),
          ...(s.showReturnsLine ? { returns: returnsLine(c, v) } : {}),
        }
      : {}),
  }
}

/** The title, with the Pre-order badge beside it on a pre-order. */
function titleHtml(c: Ctx, v: PlainVariant | undefined): string {
  const s = c.input.settings
  const badge =
    onPreorder(c, v) && s.showPreorderBadge
      ? `<span class="product-info__preorder-badge">${esc(ui.preorderBadge)}</span>`
      : ''
  return `<h1 class="product-info__title${s.uppercaseTitle ? ' h2' : ''}">${esc(c.input.product.title)}${badge}</h1>`
}

/** The returns line, in its pre-order words on a pre-order. */
function returnsLine(c: Ctx, v: PlainVariant | undefined): string {
  const s = c.input.settings
  return noteLine(
    'shield',
    onPreorder(c, v) ? s.assuranceReturnsPreorder : s.assuranceReturns,
    'returns-line',
  )
}

const ORDER = ['price', 'signals', 'picker', 'stock', 'above', 'buy', 'after'] as const

/** The data the island swaps in for each variant: its option values and the parts that differ. */
function variantData(
  c: Ctx,
  chosen: PlainVariant | undefined,
  shown: Record<string, string>,
  slots: PlainSlots,
) {
  const p = c.input.product
  const galleryOf = (v: PlainVariant | undefined) =>
    galleryForVariant(p.images as never, v as never) as unknown as PlainImage[]
  const shownImages = galleryOf(chosen)
  const list = p.variants.map((v) => {
    const parts = v === chosen ? {} : variantParts(c, v, slots)
    const diff: Record<string, string> = {}
    // The picker and the gallery follow in the island: the gallery as an order of the shown
    // pictures (`g`, only when it changes) and the slide to show (`s`).
    for (const [k, html] of Object.entries(parts)) {
      if (k !== 'picker' && k !== 'gallery' && html !== shown[k]) diff[k] = html
    }
    const images = galleryOf(v)
    const g = images.map((i) => shownImages.indexOf(i))
    const moved = g.some((x, n) => x !== n)
    return {
      id: v.id,
      o: v.optionValueIds,
      a: v.purchasable,
      s: slideForVariant(images as never, v as never),
      i: variantImageUrlsOf(v).length > 0,
      ...(moved ? { g } : {}),
      // `po`: sells on pre-order, for the theme's sticky bar label.
      ...(onPreorder(c, v) ? { po: 1 } : {}),
      p: diff,
    }
  })
  // `l`: a launch still ahead, for the island's countdown and the reload at launch; `pl`: the
  // pre-order button label the theme's sticky bar takes on a pre-order.
  const launch = c.input.launch
  const pre = c.input.preorder
  return JSON.stringify({
    product: p.id,
    v: list,
    ...(launch ? { l: launch.at } : {}),
    ...(pre ? { pl: pre.buttonLabel } : {}),
  }).replace(/</g, '\\u003c')
}

/** The whole `MainProduct` section, inside the `.shopify-section` box the React page draws. */
export function mainProductHtml(input: PlainMainProductInput, slots: PlainSlots = {}): string {
  const c: Ctx = {
    input,
    money: (paise, variantId) =>
      input.pricing
        ? formatPresentment(paise, input.pricing, variantId)
        : formatStoreMoney(paise, input.moneyFormat),
    pageUrl: `/products/${input.product.handle}`,
  }
  const { product: p, settings: s } = input
  const v = defaultVariant(p)
  const parts = variantParts(c, v, slots)
  const vendor =
    s.showVendor && p.vendor ? `<p class="product-info__vendor">${esc(p.vendor)}</p>` : ''
  const title = input.preorder ? part('title', parts.title ?? '') : titleHtml(c, v)
  const stars = s.showRating ? rating(s.ratingValue, s.ratingCount, s.showRatingInvite) : ''
  const accordion =
    s.showAccordions || (s.showPolicyPanels && input.policyPanels.length)
      ? accordions(c, p.fields)
      : ''
  const info = [
    vendor,
    title,
    stars,
    ...ORDER.map((k) => part(k, parts[k] ?? '')),
    s.showSpecs ? specGrid(p.fields, s.specFields) : '',
    part('trust', parts.trust ?? ''),
    accordion,
    s.showReturnsLine
      ? input.preorder
        ? part('returns', parts.returns ?? '')
        : noteLine('shield', s.assuranceReturns, 'returns-line')
      : '',
  ].join('')
  return [
    '<div class="shopify-section">',
    `<section class="section-product page-width${s.uppercaseTitle ? ' section-product--caps' : ''}" data-wc-product-box>`,
    breadcrumbs(p),
    `<div class="product-layout"><div class="product-layout__gallery" data-wc-part="gallery">${parts.gallery}</div><div class="product-layout__info">${info}</div></div>`,
    `<script type="application/json" data-wc-product>${variantData(c, v, parts, slots)}</script>`,
    '</section></div>',
  ].join('')
}
