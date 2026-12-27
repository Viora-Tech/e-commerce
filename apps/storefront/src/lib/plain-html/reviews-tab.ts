import {
  clipText,
  reviewsWidgetsContent as copy,
  reviewDate,
  reviewsContent as starsCopy,
} from '@commerce/blocks/parts/reviews-plain'

/**
 * The Reviews app's floating tab on a plain HTML page: what `ReviewsFloatingTab` draws on the
 * React page (a tab on the side with the store's rating that opens a panel of recent reviews),
 * written by the server with the page. Opening and closing need no script at all: the tab is the
 * panel's `popovertarget`, so the browser toggles it, closes it on Escape or a tap outside, keeps
 * `aria-expanded` right and gives focus back to the tab.
 *
 * The page carries no Tailwind (only the theme's CSS), so the look is a small scoped stylesheet
 * under `#wc-reviews-tab` / `#wc-reviews-panel` with `!important`, like the chat button
 * (`chat-launcher.ts`). The Rust storefront writes the same bytes (`reviews_tab.rs`), checked by
 * `tools/page_parity/whole.py` and the generated cases (`gen_static.ts`).
 */

/** The embed's settings, as the theme's App embeds panel stores them (defaults filled in). */
export type ReviewsTabProps = {
  label: string
  heading: string
  position: 'left' | 'right'
  showProduct: boolean
}

/** One review as the panel needs it (`WidgetReview` with its photo copies). */
export type ReviewsTabReview = {
  id: string
  rating: number
  title: string
  body: string
  name: string
  verified: boolean
  createdAt: string
  product: { title: string; handle: string } | null
  photos: string[]
  photoSets?: (string | undefined)[] | undefined
}

export type ReviewsTabData = {
  summary: { rating: number; count: number }
  reviews: ReviewsTabReview[]
}

/** How long the panel's review text may run (`clip={220}` on the React tab). */
const CLIP = 220

const escapeHtml = (v: string) =>
  v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/** `Icon name="star"` and `"close"` (packages/blocks icon.tsx), as written by React. */
const STAR = (size: number) =>
  `<svg class="icon icon--star" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true" focusable="false"><path d="M12 2.75L14.976 8.78L21.63 9.75L16.815 14.443L17.952 21.07L12 17.94L6.048 21.07L7.185 14.443L2.37 9.75L9.024 8.78L12 2.75Z" fill="currentColor"/></svg>`
const CLOSE =
  '<svg class="icon icon--close" width="14" height="14" viewBox="0 0 13 13" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true" focusable="false"><path d="M12.5 0.5L0.5 12.5" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round"/><path d="M0.5 0.5L12.5 12.5" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round"/></svg>'

/** `String(Math.round(v * 10) / 10)`, as JS prints it (`4`, `4.5`). */
export const oneDecimal = (v: number) => String(Math.round(v * 10) / 10)

/** `RatingStars` with `hideValue` (full, half and empty stars rounded to the nearest half). */
export function ratingStarsHtml(rating: number): string {
  if (!Number.isFinite(rating) || rating <= 0) return ''
  const value = Math.min(rating, 5)
  const rounded = Math.round(value * 2) / 2
  const full = Math.floor(rounded)
  const half = rounded > full
  const stars = Array.from({ length: 5 }, (_, i) => {
    const kind = i < full ? 'full' : half && i === full ? 'half' : 'empty'
    const over = kind === 'half' ? `<span class="wc-rt-half">${STAR(16)}</span>` : ''
    return `<span class="rating-stars__star rating-stars__star--${kind === 'half' ? 'empty' : kind}">${STAR(16)}${over}</span>`
  }).join('')
  return `<div class="rating-stars" role="img" aria-label="${escapeHtml(starsCopy.ratingLabel(oneDecimal(value)))}"><span class="rating-stars__icons" aria-hidden="true">${stars}</span></div>`
}

/** `WidgetReviewCard` (card style, photos and date shown). */
function cardHtml(r: ReviewsTabReview, showProduct: boolean): string {
  const photo = r.photos[0]
  const date = reviewDate(r.createdAt)
  const set = r.photoSets?.[0]
  return [
    '<li><article class="wc-rt-card">',
    ratingStarsHtml(r.rating),
    r.title ? `<h3 class="wc-rt-title">${escapeHtml(r.title)}</h3>` : '',
    r.body ? `<p class="wc-rt-body">${escapeHtml(clipText(r.body, CLIP))}</p>` : '',
    photo
      ? `<img src="${escapeHtml(photo)}"${set ? ` srcset="${escapeHtml(set)}"` : ''} sizes="7.5rem" alt="${escapeHtml(copy.photoAlt(r.name))}" loading="lazy" decoding="async" class="wc-rt-photo">`
      : '',
    '<footer class="wc-rt-foot">',
    `<span class="wc-rt-name">${escapeHtml(r.name)}</span>`,
    r.verified ? `<span class="wc-rt-verified">${escapeHtml(copy.verified)}</span>` : '',
    date ? `<span>${escapeHtml(date)}</span>` : '',
    showProduct && r.product
      ? `<a href="/products/${escapeHtml(r.product.handle)}" class="wc-rt-product">${escapeHtml(copy.of(r.product.title))}</a>`
      : '',
    '</footer></article></li>',
  ].join('')
}

/** The scoped CSS: the React tab's Tailwind classes, written out. */
function css(position: 'left' | 'right'): string {
  const side = position === 'left' ? 'left' : 'right'
  const corners =
    position === 'left'
      ? 'border-radius:0 var(--radius-m,0.5rem) var(--radius-m,0.5rem) 0!important;'
      : 'border-radius:var(--radius-m,0.5rem) 0 0 var(--radius-m,0.5rem)!important;'
  return [
    `#wc-reviews-tab{all:initial;position:fixed!important;top:50%!important;${side}:0!important;z-index:40!important;transform:translateY(-50%)!important;display:flex!important;flex-direction:column!important;align-items:center!important;gap:0.5rem!important;box-sizing:border-box!important;padding:1rem 0.625rem!important;margin:0!important;border:0!important;${corners}background:var(--color-brand,#1f1f21)!important;color:var(--color-on-brand,var(--color-bg,#fff))!important;font-family:var(--font-body,inherit)!important;font-size:0.75rem!important;line-height:1rem!important;cursor:pointer!important;touch-action:manipulation!important;box-shadow:0 10px 15px -3px rgb(0 0 0/0.1),0 4px 6px -4px rgb(0 0 0/0.1)!important;transition:scale var(--duration-press,0.14s) ease-out!important;-webkit-tap-highlight-color:transparent}`,
    '#wc-reviews-tab:active{scale:0.97}',
    '#wc-reviews-tab:focus-visible{outline:2px solid currentColor!important;outline-offset:2px!important}',
    '#wc-reviews-tab svg{display:block!important;fill:none!important}',
    '#wc-reviews-tab .wc-rt-score{font-weight:600!important;font-variant-numeric:tabular-nums!important}',
    '#wc-reviews-tab .wc-rt-label{font-weight:500!important;writing-mode:vertical-rl!important}',
    `#wc-reviews-panel{position:fixed!important;inset:auto!important;top:50%!important;${side}:3.5rem!important;z-index:40!important;transform:translateY(-50%)!important;margin:0!important;padding:0!important;box-sizing:border-box!important;flex-direction:column!important;max-height:70dvh!important;width:min(22rem,calc(100vw - 5rem))!important;overflow:hidden!important;border:1px solid var(--color-line,#e5e5e5)!important;border-radius:var(--radius-m,0.5rem)!important;background:var(--color-bg,#fff)!important;color:var(--color-ink,#1f1f21)!important;font-family:var(--font-body,inherit)!important;box-shadow:0 20px 25px -5px rgb(0 0 0/0.1),0 8px 10px -6px rgb(0 0 0/0.1)!important}`,
    '#wc-reviews-panel:popover-open{display:flex!important}',
    '#wc-reviews-panel::backdrop{background:transparent}',
    '#wc-reviews-panel .wc-rt-head{display:flex!important;align-items:flex-start!important;justify-content:space-between!important;gap:0.75rem!important;border-bottom:1px solid var(--color-line,#e5e5e5)!important;padding:0.75rem 1rem!important}',
    '#wc-reviews-panel .wc-rt-heads{display:flex!important;flex-direction:column!important;gap:0.25rem!important}',
    '#wc-reviews-panel .wc-rt-heading{font-size:1rem!important;line-height:1.5rem!important;font-weight:600!important}',
    '#wc-reviews-panel .wc-rt-based{display:flex!important;align-items:center!important;gap:0.5rem!important;font-size:0.75rem!important;line-height:1rem!important;color:var(--color-muted,#6b6b6e)!important}',
    '#wc-reviews-panel .wc-rt-close{all:initial;display:inline-flex!important;width:2rem!important;height:2rem!important;flex-shrink:0!important;align-items:center!important;justify-content:center!important;border-radius:9999px!important;color:var(--color-ink,#1f1f21)!important;cursor:pointer!important}',
    '#wc-reviews-panel .wc-rt-close:hover{background:var(--color-surface,#f4f4f6)!important}',
    '#wc-reviews-panel .wc-rt-close:focus-visible{outline:2px solid currentColor!important}',
    '#wc-reviews-panel .wc-rt-list{margin:0!important;display:flex!important;flex-direction:column!important;gap:0.75rem!important;overflow-y:auto!important;overscroll-behavior:contain!important;padding:1rem!important;list-style:none!important}',
    '#wc-reviews-panel .wc-rt-card{display:flex!important;height:100%!important;flex-direction:column!important;gap:0.75rem!important;text-align:left!important;color:var(--color-ink,#1f1f21)!important;border-radius:var(--radius-m,0.5rem)!important;background:var(--color-surface,#f4f4f6)!important;padding:1.25rem!important}',
    '#wc-reviews-panel .wc-rt-title{margin:0!important;font-size:1rem!important;line-height:1.5rem!important;font-weight:600!important}',
    '#wc-reviews-panel .wc-rt-body{margin:0!important;font-size:0.875rem!important;line-height:1.625!important}',
    '#wc-reviews-panel .wc-rt-photo{display:block!important;aspect-ratio:1/1!important;width:5rem!important;height:auto!important;border-radius:0.375rem!important;object-fit:cover!important}',
    '#wc-reviews-panel .wc-rt-foot{margin-top:auto!important;display:flex!important;flex-wrap:wrap!important;align-items:center!important;gap:0.25rem 0.5rem!important;padding-top:0.25rem!important;font-size:0.75rem!important;line-height:1rem!important;color:var(--color-muted,#6b6b6e)!important}',
    '#wc-reviews-panel .wc-rt-name{font-weight:500!important;color:var(--color-ink,#1f1f21)!important}',
    '#wc-reviews-panel .wc-rt-verified{border-radius:0.125rem!important;background:var(--color-bg,#fff)!important;padding:0.125rem 0.375rem!important;font-weight:500!important;color:var(--color-ink,#1f1f21)!important}',
    '#wc-reviews-panel .wc-rt-product{width:100%!important;overflow:hidden!important;text-overflow:ellipsis!important;white-space:nowrap!important;color:var(--color-muted,#6b6b6e)!important;text-underline-offset:2px!important}',
    '#wc-reviews-panel .wc-rt-product:hover{color:var(--color-ink,#1f1f21)!important;text-decoration:underline!important}',
    '#wc-reviews-panel .rating-stars,#wc-reviews-panel .rating-stars__icons{display:inline-flex!important;gap:0.125rem!important;color:var(--color-brand,#1f1f21)!important}',
    '#wc-reviews-panel .rating-stars__star{position:relative!important;display:inline-flex!important}',
    '#wc-reviews-panel .rating-stars__star--empty{color:var(--color-line,#e5e5e5)!important}',
    '#wc-reviews-panel .wc-rt-half{position:absolute!important;top:0!important;bottom:0!important;left:0!important;width:50%!important;overflow:hidden!important;color:var(--color-brand,#1f1f21)!important}',
    '#wc-reviews-panel .rating-stars svg{display:block!important;flex:none!important;max-width:none!important}',
  ].join('')
}

/** The tab and its panel for the end of `<body>`; empty without reviews, as on the React page. */
export function reviewsTabHtml(
  props: ReviewsTabProps,
  data: ReviewsTabData | null | undefined,
): string {
  if (!data || data.reviews.length === 0) return ''
  const position = props.position === 'left' ? 'left' : 'right'
  return [
    `<style>${css(position)}</style>`,
    `<button type="button" id="wc-reviews-tab" popovertarget="wc-reviews-panel" aria-controls="wc-reviews-panel" aria-label="${escapeHtml(copy.openTab)}">`,
    STAR(14),
    `<span class="wc-rt-score">${data.summary.rating.toFixed(1)}</span>`,
    `<span class="wc-rt-label">${escapeHtml(props.label)}</span>`,
    '</button>',
    `<section id="wc-reviews-panel" popover aria-label="${escapeHtml(props.heading)}">`,
    '<header class="wc-rt-head"><span class="wc-rt-heads">',
    `<span class="wc-rt-heading">${escapeHtml(props.heading)}</span>`,
    `<span class="wc-rt-based">${ratingStarsHtml(data.summary.rating)}${escapeHtml(copy.basedOn(data.summary.count))}</span>`,
    '</span>',
    `<button type="button" class="wc-rt-close" popovertarget="wc-reviews-panel" popovertargetaction="hide" aria-label="${escapeHtml(copy.close)}">${CLOSE}</button>`,
    '</header>',
    `<ul class="wc-rt-list">${data.reviews.map((r) => cardHtml(r, props.showProduct)).join('')}</ul>`,
    '</section>',
  ].join('')
}

/**
 * The embed's settings from what the theme stores (`resolveAppEmbeds` already merged the
 * defaults), read the way the React embed reads them.
 */
export function reviewsTabProps(raw: Record<string, unknown>): ReviewsTabProps {
  return {
    label: typeof raw.label === 'string' ? raw.label : '',
    heading: typeof raw.heading === 'string' ? raw.heading : '',
    position: raw.position === 'left' ? 'left' : 'right',
    showProduct: raw.showProduct !== false,
  }
}
