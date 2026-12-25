import type { ReviewsWidgetContext } from '@commerce/blocks'
import { reviewsWidgetContent as copy } from '@commerce/blocks/parts/reviews-plain'
import { ratingStarsHtml } from '../reviews-tab'

/**
 * The Reviews app's product widget on a plain HTML page: what `ReviewsWidget` draws on the React
 * page where an imported theme had Judge.me's (or Loox's, Yotpo's...) review widget and left a
 * slot (`data-commerce-app-block="reviews"`). The summary with its per-star bars, "Write a
 * review" (or "Sign in to review"), the filter chips, the review cards with their photos, the
 * store's reply and the helpful button, "Show more reviews" (six at a time) and the write form in
 * a dialog with photo upload. The server writes every card (the page loads at most 100); the
 * island (`REVIEWS_ISLAND`) filters, pages, votes, uploads and sends through the same
 * `/reviews/*` routes the React widget posts to.
 *
 * The shopper's own state comes from the server as on the React page: signed in and bought it
 * (the form says so), signed in without an order (`not_buyer`), or signed out (`signin` when only
 * buyers may review). A review request link (`?review=`) stays on the React page (the proxy sends
 * it there, `proxy.ts`).
 *
 * The page carries no Tailwind, so the look is a scoped stylesheet under `.wc-rv`. The Rust
 * storefront writes the same bytes (`main_product/reviews_widget.rs`), checked by
 * `generated/main-product-reviews-cases.json` and `tools/page_parity/whole.py`.
 */

/** What the plain widget needs: `ReviewsWidgetContext` without the parts the widget never draws. */
export type PlainReviewsWidget = {
  productId: string
  productTitle: string
  productImage: string | null
  storeName: string
  summary: { rating: number; count: number; stars: number[] }
  reviews: {
    id: string
    rating: number
    title: string
    body: string
    name: string
    verified: boolean
    helpful: number
    reply: string | null
    whenLabel: string
    photos: { url: string; thumb?: string | undefined }[]
  }[]
  write: 'open' | 'signin' | 'not_buyer'
  signInUrl: string
  verifiedOrder: number | null
  knownName: string
  emailKnown: boolean
  onlyVerified: boolean
  showPhotos: boolean
}

/** The widget's data from the React page's context (the same `productReviews` read). */
export function plainReviewsWidget(c: ReviewsWidgetContext): PlainReviewsWidget {
  return {
    productId: c.productId,
    productTitle: c.productTitle,
    productImage: c.productImage,
    storeName: c.storeName,
    summary: c.summary,
    reviews: c.reviews.map((r) => ({
      id: r.id,
      rating: r.rating,
      title: r.title,
      body: r.body,
      name: r.name,
      verified: r.verified,
      helpful: r.helpful,
      reply: r.reply,
      whenLabel: r.whenLabel,
      photos: r.photos.map((p) => ({ url: p.url, thumb: p.thumb })),
    })),
    write: c.write,
    signInUrl: c.signInUrl,
    verifiedOrder: c.verifiedOrder,
    knownName: c.knownName,
    emailKnown: c.emailKnown,
    onlyVerified: c.onlyVerified,
    showPhotos: c.showPhotos,
  }
}

/** Reviews shown before "Show more reviews", and how many more each tap shows. */
const PAGE = 6
const MAX_PHOTOS = 5
const ACCEPT = 'image/jpeg,image/png,image/webp'

const escapeHtml = (v: string) =>
  v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/** `Icon name="star"` / `"close"`, as React writes them. */
const STAR = (size: number) =>
  `<svg class="icon icon--star" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true" focusable="false"><path d="M12 2.75L14.976 8.78L21.63 9.75L16.815 14.443L17.952 21.07L12 17.94L6.048 21.07L7.185 14.443L2.37 9.75L9.024 8.78L12 2.75Z" fill="currentColor"/></svg>`
const CLOSE =
  '<svg class="icon icon--close" width="16" height="16" viewBox="0 0 13 13" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true" focusable="false"><path d="M12.5 0.5L0.5 12.5" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round"/><path d="M0.5 0.5L12.5 12.5" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round"/></svg>'

/** `Number.toFixed(1)` for a rating (0 to 5, one decimal already). */
const fixed1 = (v: number) => (Math.round(v * 10) / 10).toFixed(1)

/** A JS number as `String(n)` writes a whole count. */
const count = (n: number) => String(Math.trunc(n))

/** The card's round initial: the name's first letter, upper case. */
const initialOf = (name: string) => ([...name.trim()][0] ?? '').toUpperCase()

/** `ReviewsSummary`. */
function summaryHtml(s: PlainReviewsWidget['summary']): string {
  if (s.count === 0) return `<p class="wc-rv-muted wc-rv-m0">${escapeHtml(copy.noReviews)}</p>`
  const top = Math.max(1, ...s.stars)
  const rows = [5, 4, 3, 2, 1]
    .map((n) => {
      const c = s.stars[n - 1] ?? 0
      // Whole percent with up to two decimals, the same text on both servers.
      const width = Math.round((c / top) * 10000) / 100
      return `<li class="wc-rv-bar" aria-label="${escapeHtml(copy.starCount(n, c))}"><span aria-hidden="true">${escapeHtml(copy.starsRow(n))}</span><span class="wc-rv-track" aria-hidden="true"><span class="wc-rv-fill" style="width:${width}%"></span></span><span class="wc-rv-num" aria-hidden="true">${count(c)}</span></li>`
    })
    .join('')
  return `<div class="wc-rv-sum"><div class="wc-rv-avg"><span class="wc-rv-big">${fixed1(s.rating)}</span><span class="wc-rv-col">${ratingStarsHtml(s.rating)}<span class="wc-rv-small wc-rv-muted">${escapeHtml(copy.basedOn(s.count))}</span></span></div><ul class="wc-rv-bars">${rows}</ul></div>`
}

/** `ReviewCard`; past the first page it waits `hidden` for "Show more reviews". */
function cardHtml(
  r: PlainReviewsWidget['reviews'][number],
  w: PlainReviewsWidget,
  i: number,
): string {
  const photos = w.showPhotos && r.photos.length > 0
  return [
    `<article class="wc-rv-card" data-rv-rating="${count(r.rating)}"${photos ? ' data-rv-photos' : ''}${i >= PAGE ? ' hidden' : ''}>`,
    '<header class="wc-rv-who">',
    `<span class="wc-rv-initial" aria-hidden="true">${escapeHtml(initialOf(r.name))}</span>`,
    `<span class="wc-rv-name">${escapeHtml(r.name)}</span>`,
    r.verified ? `<span class="wc-rv-verified">${escapeHtml(copy.verified)}</span>` : '',
    `<span class="wc-rv-when">${escapeHtml(r.whenLabel)}</span>`,
    '</header>',
    ratingStarsHtml(r.rating),
    r.title ? `<h3 class="wc-rv-title">${escapeHtml(r.title)}</h3>` : '',
    `<p class="wc-rv-body">${escapeHtml(r.body)}</p>`,
    photos
      ? `<div class="wc-rv-photos">${r.photos
          .map(
            (p) =>
              `<a href="${escapeHtml(p.url)}" target="_blank" rel="noreferrer" class="wc-rv-photo"><img src="${escapeHtml(p.thumb ?? p.url)}" alt="${escapeHtml(copy.photoAlt(r.name))}" loading="lazy" decoding="async"></a>`,
          )
          .join('')}</div>`
      : '',
    r.reply
      ? `<div class="wc-rv-reply"><p class="wc-rv-reply-from">${escapeHtml(copy.replyFrom(w.storeName))}</p><p class="wc-rv-reply-text">${escapeHtml(r.reply)}</p></div>`
      : '',
    `<footer class="wc-rv-foot"><span>${escapeHtml(copy.helpful)}</span><button type="button" class="wc-rv-help" data-rv-help="${escapeHtml(r.id)}" aria-pressed="false"><span aria-hidden="true">\u{1F44D}</span> <span data-rv-count>${count(r.helpful)}</span></button><span role="status" data-rv-failed hidden>${escapeHtml(copy.helpfulFailed)}</span></footer>`,
    '</article>',
  ].join('')
}

/** `ReviewForm` with `StarPicker` and `ReviewPhotoInput`, and the thank-you view after it. */
function formHtml(w: PlainReviewsWidget): string {
  const f = copy.form
  const stars = [1, 2, 3, 4, 5]
    .map(
      (n) =>
        `<label class="wc-rv-star"><input type="radio" name="rating" value="${n}" class="wc-rv-sr" aria-label="${escapeHtml(f.star(n))}">${STAR(28)}</label>`,
    )
    .join('')
  return [
    `<dialog class="wc-rv-dialog" aria-label="${escapeHtml(f.title)}" data-rv-dialog>`,
    '<form class="wc-rv-form" novalidate data-rv-form>',
    '<header class="wc-rv-fhead">',
    w.productImage
      ? `<img src="${escapeHtml(w.productImage)}" alt="" width="48" height="48" loading="lazy" decoding="async" class="wc-rv-thumb">`
      : '',
    `<div class="wc-rv-ftitles"><h2 class="wc-rv-ftitle">${escapeHtml(f.title)}</h2><p class="wc-rv-fsub">${escapeHtml(w.productTitle)}</p></div>`,
    `<button type="button" class="wc-rv-x" aria-label="${escapeHtml(f.close)}" data-rv-close>${CLOSE}</button>`,
    '</header>',
    `<fieldset class="wc-rv-stars"><legend class="wc-rv-flabel">${escapeHtml(f.rating)}</legend><div class="wc-rv-starrow">${stars}</div><p class="wc-rv-small wc-rv-muted wc-rv-m0" aria-live="polite" data-rv-rating-text>${escapeHtml(f.ratingHint)}</p></fieldset>`,
    `<label class="wc-rv-field">${escapeHtml(f.reviewTitle)}<input name="title" maxlength="150" placeholder="${escapeHtml(f.reviewTitlePlaceholder)}" class="wc-rv-input"></label>`,
    `<label class="wc-rv-field">${escapeHtml(f.body)}<textarea name="body" required rows="4" maxlength="5000" placeholder="${escapeHtml(f.bodyPlaceholder)}" class="wc-rv-input"></textarea></label>`,
    `<div class="wc-rv-upload"><span class="wc-rv-flabel">${escapeHtml(f.photos)}</span><input type="file" accept="${ACCEPT}" multiple class="wc-rv-sr" tabindex="-1" data-rv-file><div class="wc-rv-tiles" data-rv-tiles></div><button type="button" class="wc-rv-add" data-rv-add>${escapeHtml(f.addPhotos(MAX_PHOTOS))}</button></div>`,
    `<label class="wc-rv-field">${escapeHtml(f.name)}<input name="name" required maxlength="80" autocomplete="name" value="${escapeHtml(w.knownName)}" class="wc-rv-input"><span class="wc-rv-hint">${escapeHtml(f.nameHelp)}</span></label>`,
    w.emailKnown
      ? ''
      : `<label class="wc-rv-field">${escapeHtml(f.email)}<input name="email" type="email" required autocomplete="email" class="wc-rv-input"><span class="wc-rv-hint">${escapeHtml(f.emailHelp)}</span></label>`,
    '<div hidden aria-hidden="true"><input type="text" name="review_website" tabindex="-1" autocomplete="off" value=""></div>',
    w.verifiedOrder
      ? `<p class="wc-rv-ok">${escapeHtml(f.verifiedNote(w.verifiedOrder))}</p>`
      : '',
    '<p class="wc-rv-error" role="alert" data-rv-error hidden></p>',
    `<button type="submit" class="btn btn--primary wc-rv-wide" data-rv-send>${escapeHtml(f.send)}</button>`,
    '</form>',
    `<div class="wc-rv-thanks" data-rv-thanks hidden><h2 class="wc-rv-ftitle">${escapeHtml(f.thanksTitle)}</h2><p class="wc-rv-m0" data-rv-thanks-text></p><button type="button" class="btn btn--primary" data-rv-done>${escapeHtml(f.done)}</button></div>`,
    '</dialog>',
  ].join('')
}

/** The whole widget, for inside the theme's slot (after its "Customer reviews" heading). */
export function reviewsWidgetHtml(w: PlainReviewsWidget): string {
  const withPhotos = w.reviews.filter((r) => r.photos.length > 0).length
  const chips: [string, string][] = [
    ['all', copy.chips.all],
    ...(w.showPhotos && withPhotos > 0
      ? [['photos', copy.chips.photos(withPhotos)] as [string, string]]
      : []),
    ['five', copy.chips.five],
    ['four', copy.chips.four],
    ['low', copy.chips.low],
  ]
  const side = [
    '<div class="wc-rv-side">',
    summaryHtml(w.summary),
    w.write === 'open'
      ? `<button type="button" class="btn btn--secondary wc-rv-wide" data-rv-compose>${escapeHtml(copy.write)}</button>`
      : w.write === 'signin'
        ? `<a class="btn btn--secondary wc-rv-wide" href="${escapeHtml(w.signInUrl)}" rel="nofollow">${escapeHtml(copy.signIn)}</a>`
        : '',
    w.onlyVerified
      ? `<p class="wc-rv-small wc-rv-muted wc-rv-m0">${escapeHtml(w.write === 'not_buyer' ? copy.notBuyer : copy.onlyBuyers)}</p>`
      : '',
    '</div>',
  ].join('')
  const list =
    w.reviews.length > 0
      ? [
          '<div class="wc-rv-main">',
          `<div class="wc-rv-chips">${chips
            .map(
              ([key, label]) =>
                `<button type="button" class="wc-rv-chip" data-rv-chip="${key}" aria-pressed="${key === 'all'}">${escapeHtml(label)}</button>`,
            )
            .join('')}</div>`,
          `<p class="wc-rv-muted wc-rv-m0" data-rv-nomatch hidden>${escapeHtml(copy.noMatch)}</p>`,
          w.reviews.map((r, i) => cardHtml(r, w, i)).join(''),
          w.reviews.length > PAGE
            ? `<button type="button" class="btn btn--secondary wc-rv-more" data-rv-more>${escapeHtml(copy.more)}</button>`
            : '',
          '</div>',
        ].join('')
      : ''
  return [
    `<style>${REVIEWS_CSS}</style>`,
    `<div class="wc-rv" data-rv data-rv-product="${escapeHtml(w.productId)}" data-rv-write="${w.write}">`,
    side,
    list,
    w.write === 'open' ? formHtml(w) : '',
    '</div>',
  ].join('')
}

/** The theme's reviews slot, open tag through its heading (`theme-import/app-blocks.ts`). */
const SLOT_ATTR = 'data-commerce-app-block="reviews"'
const SLOT_HEADING = '<h2 class="commerce-app-block__heading h4">Customer reviews</h2>'

/**
 * The section HTML with the widget written into its first reviews slot, after the heading (where
 * React's portal appends it); null when this HTML has no such slot.
 */
export function fillReviewsSlot(html: string, widget: string): string | null {
  const at = html.indexOf(SLOT_ATTR)
  if (at < 0) return null
  const close = html.indexOf('>', at)
  if (close < 0 || !html.startsWith(SLOT_HEADING, close + 1)) return null
  const end = close + 1 + SLOT_HEADING.length
  return html.slice(0, end) + widget + html.slice(end)
}

/** Every app block slot in some HTML, by name (`reviews`, `reviews-carousel`, `product-offers`). */
export function appBlockSlots(html: string): string[] {
  return [...html.matchAll(/data-commerce-app-block="([^"]*)"/g)].map((m) => m[1] ?? '')
}

const INK = 'var(--color-ink,#1f1f21)'
const MUTED = 'var(--color-muted,#6b6b6e)'
const LINE = 'var(--color-line,#e5e5e5)'
const BG = 'var(--color-bg,#fff)'
const SURFACE = 'var(--color-surface,#f4f4f6)'
const BRAND = 'var(--color-brand,#1f1f21)'
const RADIUS = 'var(--radius-m,0.5rem)'

/** The React widget's Tailwind classes, written out under `.wc-rv`. */
export const REVIEWS_CSS = [
  `.wc-rv{display:grid;grid-template-columns:minmax(0,1fr);gap:2rem;text-align:left;color:${INK};font-family:var(--font-body,inherit)}`,
  '@media (min-width:48rem){.wc-rv{grid-template-columns:18rem minmax(0,1fr);gap:3rem}}',
  '.wc-rv [hidden]{display:none!important}',
  '.wc-rv .wc-rv-m0{margin:0}',
  `.wc-rv .wc-rv-muted{color:${MUTED}}`,
  '.wc-rv .wc-rv-small{font-size:0.875rem;line-height:1.25rem}',
  '.wc-rv .wc-rv-side,.wc-rv .wc-rv-sum{display:flex;flex-direction:column;gap:1rem}',
  '.wc-rv .wc-rv-main{display:flex;min-width:0;flex-direction:column;gap:1rem}',
  '.wc-rv .wc-rv-avg{display:flex;align-items:center;gap:0.75rem}',
  `.wc-rv .wc-rv-big{font-family:var(--font-heading,inherit);font-size:3rem;line-height:1;font-weight:700;color:${INK};font-variant-numeric:tabular-nums}`,
  '.wc-rv .wc-rv-col{display:flex;flex-direction:column;gap:0.25rem}',
  '.wc-rv .wc-rv-bars{margin:0;padding:0;list-style:none;display:flex;flex-direction:column;gap:0.5rem}',
  `.wc-rv .wc-rv-bar{display:grid;grid-template-columns:2rem 1fr 2rem;align-items:center;gap:0.5rem;font-size:0.875rem;line-height:1.25rem;color:${MUTED}}`,
  `.wc-rv .wc-rv-track{height:0.5rem;overflow:hidden;border-radius:9999px;background:${LINE}}`,
  `.wc-rv .wc-rv-fill{display:block;height:100%;border-radius:9999px;background:${INK}}`,
  '.wc-rv .wc-rv-num{text-align:right;font-variant-numeric:tabular-nums}',
  '.wc-rv .wc-rv-wide{width:100%}',
  '.wc-rv .wc-rv-more{align-self:flex-start}',
  '.wc-rv .wc-rv-chips{display:flex;flex-wrap:wrap;gap:0.5rem}',
  `.wc-rv .wc-rv-chip{display:inline-flex!important;min-height:2.25rem;align-items:center;margin:0;border:1px solid ${LINE}!important;border-radius:9999px!important;background:${SURFACE}!important;color:${INK}!important;padding:0 0.875rem!important;font:inherit;font-size:0.875rem;line-height:1.25rem;cursor:pointer;touch-action:manipulation;transition:color .15s ease-out,background-color .15s ease-out,border-color .15s ease-out,scale var(--duration-press,0.14s) ease-out}`,
  `.wc-rv .wc-rv-chip:hover{border-color:${INK}!important}`,
  '.wc-rv .wc-rv-chip:active{scale:0.97}',
  `.wc-rv .wc-rv-chip[aria-pressed="true"]{border-color:${INK}!important;background:${INK}!important;color:${BG}!important}`,
  `.wc-rv .wc-rv-card{display:flex;flex-direction:column;gap:0.75rem;border-top:1px solid ${LINE};padding-top:1.5rem}`,
  '.wc-rv .wc-rv-who{display:flex;flex-wrap:wrap;align-items:center;gap:0.25rem 0.75rem}',
  `.wc-rv .wc-rv-initial{display:flex;width:2.25rem;height:2.25rem;flex-shrink:0;align-items:center;justify-content:center;border-radius:9999px;background:${BG};font-size:0.875rem;font-weight:600;color:${INK}}`,
  `.wc-rv .wc-rv-name{font-weight:500;color:${INK}}`,
  `.wc-rv .wc-rv-verified{border-radius:0.125rem;background:${SURFACE};padding:0.125rem 0.5rem;font-size:0.75rem;line-height:1rem;font-weight:500;color:${INK}}`,
  `.wc-rv .wc-rv-when{margin-left:auto;font-size:0.75rem;line-height:1rem;color:${MUTED}}`,
  `.wc-rv .wc-rv-title{margin:0;font-size:1rem;line-height:1.5rem;font-weight:600;color:${INK}}`,
  `.wc-rv .wc-rv-body{margin:0;white-space:pre-line;color:${INK}}`,
  '.wc-rv .wc-rv-photos{display:flex;flex-wrap:wrap;gap:0.5rem}',
  `.wc-rv .wc-rv-photo{display:block;width:5rem;height:5rem;overflow:hidden;border:1px solid ${LINE};border-radius:0.375rem;transition:scale var(--duration-press,0.14s) ease-out}`,
  '.wc-rv .wc-rv-photo:active{scale:0.98}',
  '.wc-rv .wc-rv-photo img{display:block;width:100%;height:100%;object-fit:cover}',
  `.wc-rv .wc-rv-reply{border-radius:0.375rem;background:${BG};padding:0.75rem 1rem}`,
  `.wc-rv .wc-rv-reply-from{margin:0;font-size:0.875rem;line-height:1.25rem;font-weight:500;color:${INK}}`,
  `.wc-rv .wc-rv-reply-text{margin:0.25rem 0 0;white-space:pre-line;font-size:0.875rem;line-height:1.25rem;color:${MUTED}}`,
  `.wc-rv .wc-rv-foot{display:flex;flex-wrap:wrap;align-items:center;gap:0.5rem;font-size:0.75rem;line-height:1rem;color:${MUTED}}`,
  `.wc-rv .wc-rv-help{display:inline-flex!important;min-height:2rem;align-items:center;gap:0.25rem;margin:0;border:0!important;border-radius:0.375rem;background:none!important;padding:0 0.5rem!important;font:inherit;color:inherit!important;cursor:pointer;touch-action:manipulation;transition:color .15s}`,
  `.wc-rv .wc-rv-help:hover,.wc-rv .wc-rv-help:disabled{color:${INK}!important}`,
  `.wc-rv .rating-stars,.wc-rv .rating-stars__icons{display:inline-flex;gap:0.125rem;color:${BRAND}}`,
  '.wc-rv .rating-stars__star{position:relative;display:inline-flex}',
  `.wc-rv .rating-stars__star--empty{color:${LINE}}`,
  `.wc-rv .wc-rt-half{position:absolute;top:0;bottom:0;left:0;width:50%;overflow:hidden;color:${BRAND}}`,
  '.wc-rv svg{display:block;flex:none;max-width:none}',
  `.wc-rv .wc-rv-dialog{margin:auto!important;max-height:92dvh;width:min(32.5rem,calc(100vw - 2rem));overflow-y:auto;overscroll-behavior:contain;border:1px solid ${LINE};border-radius:${RADIUS};background:${SURFACE};color:${INK};padding:0}`,
  '.wc-rv .wc-rv-dialog::backdrop{background:rgb(0 0 0/0.55)}',
  '.wc-rv .wc-rv-form{display:flex;flex-direction:column;gap:1.25rem;padding:1.5rem}',
  '.wc-rv .wc-rv-thanks{display:flex;flex-direction:column;align-items:flex-start;gap:0.75rem;padding:1.5rem}',
  '.wc-rv .wc-rv-fhead{display:flex;align-items:flex-start;gap:0.75rem}',
  `.wc-rv .wc-rv-thumb{width:3rem;height:3rem;flex-shrink:0;border:1px solid ${LINE};border-radius:0.375rem;object-fit:cover}`,
  '.wc-rv .wc-rv-ftitles{display:flex;min-width:0;flex:1;flex-direction:column}',
  `.wc-rv .wc-rv-ftitle{margin:0;font-size:1.25rem;line-height:1.75rem;font-weight:600;color:${INK}}`,
  `.wc-rv .wc-rv-fsub{margin:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:0.875rem;line-height:1.25rem;color:${MUTED}}`,
  `.wc-rv .wc-rv-x{display:flex!important;width:2.25rem;height:2.25rem;align-items:center;justify-content:center;margin:0;border:0!important;border-radius:0.375rem;background:none!important;padding:0!important;color:${MUTED}!important;cursor:pointer;touch-action:manipulation}`,
  `.wc-rv .wc-rv-x:hover{color:${INK}!important}`,
  '.wc-rv .wc-rv-stars{margin:0;display:flex;flex-direction:column;gap:0.25rem;border:0;padding:0}',
  `.wc-rv .wc-rv-flabel{padding:0;font-size:0.875rem;line-height:1.25rem;font-weight:500;color:${INK}}`,
  '.wc-rv .wc-rv-stars .wc-rv-flabel{margin-bottom:0.5rem}',
  '.wc-rv .wc-rv-starrow{display:flex;align-items:center;gap:0.25rem}',
  `.wc-rv .wc-rv-star{display:flex;width:2.75rem;height:2.75rem;align-items:center;justify-content:center;border-radius:0.375rem;color:${LINE};cursor:pointer;touch-action:manipulation;transition:color .15s ease-out,scale var(--duration-press,0.14s) ease-out}`,
  '.wc-rv .wc-rv-star:active{scale:0.97}',
  `.wc-rv .wc-rv-star[data-on]{color:${BRAND}}`,
  `.wc-rv .wc-rv-star:has(:focus-visible){outline:2px solid ${BRAND}}`,
  '.wc-rv .wc-rv-sr{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border-width:0}',
  `.wc-rv .wc-rv-field{display:flex;flex-direction:column;gap:0.375rem;font-size:0.875rem;line-height:1.25rem;font-weight:500;color:${INK}}`,
  `.wc-rv .wc-rv-input{box-sizing:border-box;width:100%;margin:0;border:1px solid ${LINE};border-radius:0.375rem;background:${BG};padding:0.625rem 0.75rem;font:inherit;font-size:1rem;line-height:1.5rem;font-weight:400;color:${INK};outline:none;transition:border-color .15s}`,
  '@media (min-width:48rem){.wc-rv .wc-rv-input{font-size:0.875rem;line-height:1.25rem}}',
  `.wc-rv .wc-rv-input:focus-visible{border-color:${BRAND}}`,
  `.wc-rv .wc-rv-hint{font-weight:400;color:${MUTED}}`,
  '.wc-rv .wc-rv-upload{display:flex;flex-direction:column;gap:0.5rem}',
  '.wc-rv .wc-rv-tiles{display:flex;flex-wrap:wrap;gap:0.5rem}',
  `.wc-rv .wc-rv-tile{position:relative;display:flex;width:4rem;height:4rem;align-items:center;justify-content:center;overflow:hidden;border:1px solid ${LINE};border-radius:0.375rem;background:${SURFACE};font-size:0.75rem;line-height:1rem;color:${MUTED};text-align:center}`,
  '.wc-rv .wc-rv-tile img{display:block;width:100%;height:100%;object-fit:cover}',
  `.wc-rv .wc-rv-tile button{position:absolute;top:0.125rem;right:0.125rem;display:flex!important;width:1.5rem;height:1.5rem;align-items:center;justify-content:center;margin:0;border:0!important;border-radius:9999px;background:${BG}!important;opacity:0.9;padding:0!important;color:${INK}!important;cursor:pointer}`,
  '.wc-rv .wc-rv-tile button svg{width:0.75rem;height:0.75rem}',
  `.wc-rv .wc-rv-add{display:flex!important;min-height:3.5rem;width:100%;align-items:center;justify-content:center;margin:0;border:1px dashed ${LINE}!important;border-radius:0.375rem;background:none!important;font:inherit;font-size:0.875rem;line-height:1.25rem;color:${MUTED}!important;cursor:pointer;touch-action:manipulation;transition:color .15s}`,
  `.wc-rv .wc-rv-add:hover{color:${INK}!important}`,
  `.wc-rv .wc-rv-ok{margin:0;border-radius:0.375rem;background:color-mix(in srgb,var(--color-success,#15803d) 10%,transparent);padding:0.625rem 0.75rem;font-size:0.875rem;line-height:1.25rem;color:var(--color-success,#15803d)}`,
  '.wc-rv .wc-rv-error{margin:0;font-size:0.875rem;line-height:1.25rem;color:var(--color-danger,#b91c1c)}',
].join('')

/**
 * The widget's script: chips and "Show more reviews", helpful votes, and the write form (stars,
 * photo upload shrunk in the browser, send). Posts where the React widget does (`/reviews/photo`,
 * `/reviews/submit`, `/reviews/helpful`); `?write_review` or a review card's `?write=1` opens the
 * form on arrival, as on the React page. Listeners sit on the document and state is kept per
 * widget, so a copy the theme's tabs script makes of the panel (desktop tabs and mobile
 * accordion) works as well as the original. The form's dialog moves to the end of `<body>` when
 * first opened: inside a shut tab (`hidden`) a modal dialog would block the page unseen.
 */
export const REVIEWS_ISLAND = `(()=>{
const C=${JSON.stringify({
  ratingNames: copy.form.ratingNames,
  hint: copy.form.ratingHint,
  sending: copy.form.sending,
  send: copy.form.send,
  thanks: copy.helpfulThanks,
  live: copy.form.thanksLive,
  held: copy.form.thanksHeld,
  uploading: copy.form.uploading,
  remove: copy.form.removePhoto,
  errors: copy.form.errors,
})};
const PAGE=${PAGE},MAX=${MAX_PHOTOS},LONG=2000;
const FILTERS={all:()=>true,photos:a=>a.hasAttribute('data-rv-photos'),five:a=>a.dataset.rvRating==='5',four:a=>a.dataset.rvRating==='4',low:a=>Number(a.dataset.rvRating)<=3};
const states=new WeakMap();
const st=root=>{let s=states.get(root);if(!s){s={chip:'all',shown:PAGE,rating:0,photos:[],uploading:0,done:null};states.set(root,s)}return s};
const $=(root,q)=>root.querySelector(q);
const home=new WeakMap();
const D=root=>st(root).d||$(root,'[data-rv-dialog]');
const rootOf=t=>{const r=t.closest('[data-rv]');if(r)return r;const d=t.closest('[data-rv-dialog]');return d?home.get(d)||null:null};
const draw=root=>{const s=st(root),cards=[...root.querySelectorAll('.wc-rv-card')],list=cards.filter(FILTERS[s.chip]||FILTERS.all);cards.forEach(c=>{c.hidden=true});list.slice(0,s.shown).forEach(c=>{c.hidden=false});const none=$(root,'[data-rv-nomatch]'),more=$(root,'[data-rv-more]');if(none)none.hidden=list.length>0;if(more)more.hidden=list.length<=s.shown};
const showErr=(root,m)=>{const e=$(D(root),'[data-rv-error]');e.textContent=m||'';e.hidden=!m};
const paint=root=>{const s=st(root),d=D(root);d.querySelectorAll('.wc-rv-star').forEach((x,i)=>x.toggleAttribute('data-on',i<s.rating));$(d,'[data-rv-rating-text]').textContent=s.rating>0?s.rating+' out of 5 · '+(C.ratingNames[s.rating]||''):C.hint};
const tiles=root=>{const s=st(root),d=D(root),box=$(d,'[data-rv-tiles]'),close=$(d,'[data-rv-close] svg').outerHTML;box.innerHTML='';
s.photos.forEach(p=>{const t=document.createElement('span');t.className='wc-rv-tile';const img=document.createElement('img');img.src=p.url;img.alt='';const x=document.createElement('button');x.type='button';x.setAttribute('aria-label',C.remove);x.dataset.rvRemove=p.token;x.innerHTML=close;t.append(img,x);box.append(t)});
for(let i=0;i<s.uploading;i++){const t=document.createElement('span');t.className='wc-rv-tile';t.textContent=C.uploading;box.append(t)}$(d,'[data-rv-add]').hidden=s.photos.length+s.uploading>=MAX};
const open=root=>{const s=st(root),d=D(root);if(!d)return;const f=$(d,'[data-rv-form]');
// Out of the theme's tab panel (hidden while its tab is shut) into the page, where it shows.
if(!s.d){const w=document.createElement('div');w.className='wc-rv wc-rv-portal';document.body.append(w);w.append(d);s.d=d;home.set(d,root)}f.reset();Object.assign(s,{rating:0,photos:[],uploading:0,done:null});paint(root);tiles(root);showErr(root,'');f.hidden=false;$(d,'[data-rv-thanks]').hidden=true;d.showModal()};
const shrink=async f=>{try{const b=await createImageBitmap(f);const k=Math.min(1,LONG/Math.max(b.width,b.height));const c=document.createElement('canvas');c.width=Math.round(b.width*k);c.height=Math.round(b.height*k);c.getContext('2d').drawImage(b,0,0,c.width,c.height);b.close();const o=await new Promise(r=>c.toBlob(r,'image/jpeg',0.85));return o||f}catch{return f}};
const upload=async f=>{const body=new FormData();body.set('photo',await shrink(f),f.name.replace(/\\.[^.]+$/,'')||'photo');const r=await fetch('/reviews/photo',{method:'POST',body});const d=await r.json().catch(()=>null);return r.ok&&d&&d.ok?{token:d.token,url:d.url}:null};
const vote=async(root,b)=>{if(b.disabled)return;const out=$(b,'[data-rv-count]'),fail=b.parentElement.querySelector('[data-rv-failed]');const n=Number(out.textContent.replace(C.thanks,''))||0;
const set=(v,on)=>{b.disabled=on;b.setAttribute('aria-pressed',String(on));out.textContent=(on?C.thanks+' ':'')+v};set(n+1,true);if(fail)fail.hidden=true;
try{const r=await fetch('/reviews/helpful',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({id:b.dataset.rvHelp})});const d=await r.json().catch(()=>null);if(r.ok&&d&&d.ok&&typeof d.count==='number')set(d.count,true);else throw 0}catch{set(n,false);if(fail)fail.hidden=false}};
document.addEventListener('click',e=>{const t=e.target instanceof Element?e.target:null,root=t&&rootOf(t);if(!root)return;const s=st(root);
const chip=t.closest('[data-rv-chip]');if(chip){s.chip=chip.dataset.rvChip;s.shown=PAGE;root.querySelectorAll('[data-rv-chip]').forEach(x=>x.setAttribute('aria-pressed',String(x===chip)));draw(root);return}
if(t.closest('[data-rv-more]')){s.shown+=PAGE;draw(root);return}
const help=t.closest('[data-rv-help]');if(help){vote(root,help);return}
if(t.closest('[data-rv-compose]')){open(root);return}
if(t.closest('[data-rv-close]')){D(root).close();return}
if(t.closest('[data-rv-done]')){if(s.done==='published')location.reload();else D(root).close();return}
if(t.closest('[data-rv-add]')){$(D(root),'[data-rv-file]').click();return}
const rm=t.closest('[data-rv-remove]');if(rm){s.photos=s.photos.filter(p=>p.token!==rm.dataset.rvRemove);tiles(root)}});
document.addEventListener('change',async e=>{const t=e.target instanceof Element?e.target:null,root=t&&rootOf(t);if(!root)return;const s=st(root);
if(t.matches('.wc-rv-star input')){s.rating=Number(t.value);paint(root);return}
if(!t.matches('[data-rv-file]'))return;const files=[...(t.files||[])].slice(0,MAX-s.photos.length);t.value='';if(!files.length)return;s.uploading=files.length;tiles(root);const added=[];
for(const f of files){const p=await upload(f).catch(()=>null);if(p)added.push(p);else showErr(root,C.errors.photo);s.uploading--;tiles(root)}s.photos=[...s.photos,...added].slice(0,MAX);tiles(root)});
document.addEventListener('submit',async e=>{const f=e.target instanceof Element?e.target.closest('[data-rv-form]'):null,root=f&&rootOf(f);if(!root)return;e.preventDefault();const s=st(root);
if(s.rating===0){showErr(root,C.errors.rating);return}
const body=new FormData(f);body.set('product_id',root.dataset.rvProduct);body.set('rating',String(s.rating));s.photos.forEach(p=>body.append('photos',p.token));
const btn=$(f,'[data-rv-send]');btn.disabled=true;btn.textContent=C.sending;showErr(root,'');
try{const r=await fetch('/reviews/submit',{method:'POST',body});const d=await r.json().catch(()=>null);
if(r.ok&&d&&d.ok){s.done=d.status;f.hidden=true;const th=$(D(root),'[data-rv-thanks]');th.hidden=false;$(th,'[data-rv-thanks-text]').textContent=s.done==='published'?C.live:C.held}
else showErr(root,(d&&d.ok===false&&d.error&&C.errors[d.error])||C.errors.generic)}catch{showErr(root,C.errors.generic)}
finally{btn.disabled=false;btn.textContent=C.send}});
const q=new URLSearchParams(location.search),first=document.querySelector('[data-rv]');
if(first&&first.dataset.rvWrite==='open'&&(q.has('write_review')||q.get('write')==='1'))open(first);
})()`
