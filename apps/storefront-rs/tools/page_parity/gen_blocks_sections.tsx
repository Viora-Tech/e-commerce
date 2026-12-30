/**
 * Exact-HTML cases for the Blocks theme's page sections and the last kit and Blocks blocks Rust
 * draws (`blocks/sections.rs`, `blocks/more.rs`): each case is one stored block (a section with
 * its own starting content, or one block) with the props its loaders add (`inject`, `grids`, the
 * same JSON the Rust loaders put in `Content`), and React's `renderToString` of `renderBlock`
 * over the real `createBlocksConfig` components. It also writes the blocks' `defaultProps`
 * (`generated/blocks-defaults.json`), which the Rust writers start from.
 *
 * Bun finds React from the importing file's folder, so run a copy that sits next to a copy of
 * packages/blocks/src (imports pointed at `./src/`), with a tsconfig whose `paths` name React,
 * Puck and the workspace packages:
 *
 *   sed 's#../../../../packages/blocks/src/#./src/#' <this file> > <dir>/gen-blocks-sections.tsx
 *   cd <dir> && bun --no-env-file gen-blocks-sections.tsx <cases.json> <defaults.json>
 */
import { writeFileSync } from 'node:fs'
import { renderToString } from 'react-dom/server'
import { createBlocksConfig } from '../../../../packages/blocks/src/puck-config'
import { renderBlock } from '../../../../packages/blocks/src/slots'

const [out, defaultsOut] = process.argv.slice(2)
if (!out || !defaultsOut) throw new Error('usage: gen_blocks_sections.tsx <cases.json> <defaults.json>')

const config = createBlocksConfig(async () => [], {} as never, [], new Set<string>())
const components = config.components as unknown as Record<string, { defaultProps?: Record<string, unknown> }>

type Item = { type: string; props: Record<string, unknown> }
type Meta = { inject?: Record<string, Record<string, unknown>>; grids?: Record<string, unknown[]>; later?: boolean; pageProduct?: unknown }

/** The types whose `defaultProps` the Rust writers read. */
const TYPES = [
  'BlocksAnnouncementBar', 'BlocksHero', 'BlocksFeaturedProducts', 'BlocksCollectionList', 'BlocksImageWithText',
  'BlocksFeatures', 'BlocksNewsletter', 'BlocksSlideshow', 'BlocksLogoList', 'BlocksTestimonials', 'BlocksFaq',
  'BlocksRichText', 'BlocksVideo', 'BlocksMultirow', 'BlocksRelatedProducts', 'BlocksRecentlyViewed',
  'BlocksSaleBanner', 'BlocksContactForm', 'KitVideo', 'KitPopup', 'KitSticky',
  'BlocksMorePosts', 'BlocksPostGrid', 'BlocksMainNotFound', 'BlocksDeliveryEstimate', 'BlocksProductDescription',
  'BlocksPredictiveSearch', 'BlocksCartLines', 'BlocksCartNote', 'BlocksCartSummary', 'BlocksCheckoutButton',
  'BlocksFreeShipping',
]
writeFileSync(defaultsOut, `${JSON.stringify(Object.fromEntries(TYPES.map((t) => [t, components[t]?.defaultProps ?? null])), null, 1)}\n`)

function withResolved(item: Item, meta: Meta): Item {
  const props = { ...item.props }
  const extra = meta.inject?.[String(props.id ?? '')]
  if (extra) Object.assign(props, extra)
  const grid = meta.grids?.[String(props.id ?? '')]
  if (item.type === 'BlocksProductGrid' && grid)
    Object.assign(props, { resolved: grid, hasCard: Array.isArray(props.content) && props.content.length > 0 })
  for (const [k, v] of Object.entries(props))
    if (Array.isArray(v) && v.every((c) => c && typeof c === 'object' && 'type' in c && 'props' in c))
      props[k] = v.map((c) => withResolved(c as Item, meta))
  return { ...item, props }
}

function draw(item: Item, meta: Meta): string {
  // A product page's product (`metadata.product`, which Product information reads).
  // On a product page the storefront hands the delivery checker its PIN code check (`appBlockContext`).
  const appBlockContext = meta.pageProduct ? { deliveryChecker: { estimate: async () => ({ ok: false, error: '' }) } } : undefined
  const metadata = { loadLater: meta.later ? async () => ({}) : undefined, product: meta.pageProduct, appBlockContext }
  const puck = { metadata, isEditing: false, renderDropZone: () => null, dragRef: null }
  return renderToString(renderBlock(withResolved(item, meta) as never, components as never, puck) as never)
}

/** Gives every block of a tree an id (`<prefix>-<n>`), as Puck does when one is added. */
function withIds(item: Item, prefix: string, n = { i: 0 }): Item {
  const props: Record<string, unknown> = { ...item.props }
  if (typeof props.id !== 'string') props.id = `${prefix}-${n.i++}`
  for (const [k, v] of Object.entries(props))
    if (Array.isArray(v) && v.every((c) => c && typeof c === 'object' && 'type' in c && 'props' in c))
      props[k] = v.map((c) => withIds(c as Item, prefix, n))
  return { type: item.type, props }
}

function blocksOf(value: unknown, found: Item[] = []): Item[] {
  if (Array.isArray(value)) for (const v of value) blocksOf(v, found)
  else if (value && typeof value === 'object') {
    const o = value as Item
    if (typeof o.type === 'string' && o.props && typeof o.props === 'object') found.push(o)
    for (const v of Object.values(o)) blocksOf(v, found)
  }
  return found
}

/** Card products as `listCardProducts` gives them. */
function cardProducts(k: number, from = 0) {
  return Array.from({ length: k }, (_, j) => {
    const i = j + from
    return {
      id: `p${i}`,
      handle: `prod-${i}`,
      title: `Product ${i} & "co"`,
      vendor: 'Brand',
      productType: 'Mouse',
      pricePaise: 499900 + i * 100,
      mrpPaise: i % 2 ? 599900 : null,
      available: i % 4 === 3 ? 0 : 5,
      images: i % 5 === 4 ? [] : [{ url: `/m/p${i}.jpg`, alt: i % 2 ? `Alt ${i}` : null }, { url: `/m/p${i}b.jpg`, alt: null }],
      quickAddVariantId: `v${i}`,
      createdAt: '2026-01-01T00:00:00.000Z',
    }
  })
}

/** The collection product grids' products, by block id. */
function gridsFor(item: Item): Record<string, unknown[]> {
  const grids: Record<string, unknown[]> = {}
  let n = 0
  for (const b of blocksOf(item))
    if (b.type === 'BlocksProductGrid' && ['collection', 'related', 'recommended', 'closest', 'recent', 'picked'].includes(String(b.props.source ?? 'collection')))
      grids[String(b.props.id)] = cardProducts(4, n++ * 4)
  return grids
}

/** Posts as `toCardArticle` gives them. */
function cardArticles(k: number, pictures: 'all' | 'some' | 'none' = 'some') {
  return Array.from({ length: k }, (_, i) => ({
    id: `a${i}`,
    href: `/blogs/news/post-${i}`,
    title: `Post ${i} & "more" <b>`,
    excerpt: `Excerpt ${i}`,
    author: 'Writer',
    publishedAt: `2026-12-0${(i % 9) + 1}T10:00:00.000Z`,
    dateLabel: `${(i % 9) + 1} Dec 2026`,
    imageUrl: pictures === 'none' || (pictures === 'some' && i % 2) ? null : `/m/post-${i}.jpg`,
    ...(i % 3 === 0 && pictures !== 'none' ? { imageVariants: variants } : {}),
    imageAlt: null,
    blogTitle: 'News',
  }))
}

/** A collection as `listCollections` gives it (`CardCollection`). */
const collectionOf = (n: number, picture = true) => ({
  handle: `col-${n}`,
  title: `Collection ${n} & "co"`,
  imageUrl: picture ? `/m/col-${n}.jpg` : null,
  ...(picture && n % 2 ? { imageVariants: variants } : {}),
  productCount: n === 1 ? 1 : n * 7,
})

/** What the loaders give the blocks of a case: posts and collections, by block id. */
function injectFor(item: Item): Record<string, Record<string, unknown>> {
  const inject: Record<string, Record<string, unknown>> = {}
  let n = 0
  for (const b of blocksOf(item)) {
    n += 1
    if (b.type === 'BlocksPostGrid' && !('resolved' in b.props)) inject[String(b.props.id)] = { resolved: cardArticles(3) }
    if (b.type === 'BlocksCollectionCard' && !('resolved' in b.props)) inject[String(b.props.id)] = { resolved: collectionOf(n, n % 3 !== 0) }
  }
  return inject
}

const cases: { name: string; item: Item; meta: Meta }[] = []
const add = (name: string, item: Item, meta: Meta = {}) => {
  const it = withIds(item, name)
  cases.push({ name, item: it, meta: { grids: gridsFor(it), inject: injectFor(it), ...meta } })
}
const defaults = (type: string) => structuredClone(components[type]?.defaultProps ?? {}) as Record<string, unknown>
const of = (type: string, props: Record<string, unknown> = {}): Item => ({ type, props: { ...defaults(type), ...props } })
const one = (type: string, props: Record<string, unknown> = {}): Item => ({ type, props })

const variants = {
  '320': { avif: '/m/a-w320.avif', webp: '/m/a-w320.webp' },
  '1920': { avif: '/m/a-w1920.avif', webp: '/m/a-w1920.webp' },
}

// ---- Page sections, each with its own starting content ----
const SECTIONS = TYPES.slice(0, 18)
for (const t of SECTIONS) {
  add(`${t}-default`, of(t))
  // Saved with only some settings: the rest come from the defaults.
  add(`${t}-saved`, one(t, { content: defaults(t).content }))
  add(`${t}-colours`, of(t, { colours: { background: '#112233', text: '#fefefe' }, contentWidth: 'full', paddingTop: 0, paddingBottom: 120 }))
  add(`${t}-wide`, of(t, { contentWidth: 'wide', direction: 'row', reverse: true, gap: 8 }))
}
add('announce-dismiss', of('BlocksAnnouncementBar', { dismissible: true }))
add('announce-link', of('BlocksAnnouncementBar', { href: '/collections/sale?x=1&y="2"' }))
add('announce-link-bad', of('BlocksAnnouncementBar', { href: 'javascript:alert(1)', dismissible: true }))
add('announce-link-dismiss', of('BlocksAnnouncementBar', { href: 'https://example.com/a', dismissible: true, colours: { background: '#000', text: '' } }))
add('hero-picture', of('BlocksHero', { backgroundImage: { url: '/m/hero.jpg', alt: 'A desk & "mouse"', variants } }))
add('hero-picture-noalt', of('BlocksHero', { backgroundImage: { url: '/m/hero.jpg', alt: '' }, overlay: 0, height: 'large' }))
add('hero-video', of('BlocksHero', { backgroundVideo: 'https://cdn.example.com/a.mp4', overlay: 95, height: 'small' }))
add('hero-video-bad', of('BlocksHero', { backgroundVideo: '//evil.example/a.mp4', height: 'nope' }))
add('hero-both', of('BlocksHero', { backgroundImage: { url: ' /m/hero.png ', alt: ' ' }, backgroundVideo: ' /m/a.webm', overlay: '30' }))
add('hero-link', of('BlocksHero', { href: '/pages/about' }))
add('richtext-picture', of('BlocksRichText', { backgroundImage: { url: '/m/back.jpg', alt: 'Back', variants } }))
add('richtext-picture-overlay', of('BlocksRichText', { backgroundImage: { url: '/m/back.jpg', alt: '' }, overlay: 50 }))
add('richtext-link', of('BlocksRichText', { href: '/pages/x' }))
add('features-link-bad', of('BlocksFeatures', { href: '//evil' }))
add('image-text-right', of('BlocksImageWithText', { imageSide: 'right' }))
add('image-text-right-col', of('BlocksImageWithText', { imageSide: 'right', direction: 'column' }))
add('related-hide', of('BlocksRelatedProducts', { hideEmpty: true, content: [one('BlocksHeading', { text: 'Related' })] }))
add('related-show', of('BlocksRelatedProducts', { hideEmpty: false, content: [one('BlocksHeading', { text: 'Related' })] }))
add('recent-frame', of('BlocksRecentlyViewed', { content: [one('BlocksHeading', { text: 'Recent' })] }))
add('sale-colours', of('BlocksSaleBanner', { colours: { background: '#ff0000', text: '#ffffff' }, content: [one('BlocksHeading', { text: 'Sale' })] }))

// ---- Video ----
const video = (name: string, props: Record<string, unknown>) => add(`video-${name}`, of('KitVideo', props))
video('none', {})
video('bad', { src: 'javascript:x' })
video('file', { src: '/m/clip.mp4' })
video('file-priority', { src: 'https://cdn.example.com/clip.mp4', priority: true })
video('file-priority-still', { src: '/m/clip.mp4', priority: true, autoplay: false, controls: true, poster: { url: '/m/still.jpg', alt: 'Still & "shot"', variants } })
video('file-phone', { src: '/m/clip.mp4', mobileSrc: '/m/clip-phone.mp4', fit: 'contain', ratio: '4/5' })
video('file-phone-bad', { src: '/m/clip.mp4', mobileSrc: 'ftp://x', ratio: 'natural', loop: false })
video('file-fill', { src: '/m/clip.mp4', ratio: 'fill', autoplay: false, poster: { url: '/m/still.jpg', alt: '' } })
video('file-square-noloop', { src: '/m/clip.mp4', ratio: '1/1', loop: false, controls: true })
video('file-odd-ratio', { src: '/m/clip.mp4', ratio: '3/2', fit: 'odd' })
video('file-poster-bad', { src: '/m/clip.mp4', poster: { url: 'data:x', alt: 'x' } })
video('youtube', { src: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' })
video('youtube-still', { src: 'https://youtu.be/dQw4w9WgXcQ', autoplay: false, controls: true, poster: { url: '/m/still.jpg', alt: 'Watch <it>', variants } })
video('youtube-noloop', { src: 'https://youtube.com/shorts/dQw4w9WgXcQ', loop: false, ratio: '1/1' })
video('vimeo', { src: 'https://vimeo.com/123456', autoplay: false, poster: { url: '/m/still.jpg', alt: '' } })
video('vimeo-auto', { src: 'https://player.vimeo.com/video/987', autoplay: true, controls: true, ratio: 'fill' })

// ---- Pop-up and sticky bar ----
const inside = [one('BlocksHeading', { text: 'Hello & "welcome"' }), one('BlocksText', { body: '<p>Body</p>' })]
add('popup', of('KitPopup', { content: inside }))
add('popup-exit', of('KitPopup', { content: inside, trigger: 'exit', againDays: 0, size: 'small' }))
add('popup-scroll', of('KitPopup', { content: inside, trigger: 'scroll', delay: 500, againDays: '400', size: 'large' }))
add('popup-odd', of('KitPopup', { content: [], trigger: 'delay', delay: 'x', againDays: -3, size: 'huge' }))
add('popup-noid', { type: 'KitPopup', props: { ...defaults('KitPopup'), id: undefined, content: inside } })
for (const position of ['bottom', 'top'])
  for (const devices of ['all', 'phone'])
    for (const show of ['always', 'scrolled'])
      add(`sticky-${position}-${devices}-${show}`, of('KitSticky', { content: inside, position, devices, show }))
add('sticky-odd', of('KitSticky', { content: [], position: 'side', devices: 'x', show: 'y' }))

// ---- Blog post page and 404 ----
add('more-posts', of('BlocksMorePosts'))
add('more-posts-none', of('BlocksMorePosts', { content: [one('BlocksHeading', { text: 'More' }), of('BlocksPostGrid', { resolved: [] })] }))
add('not-found', of('BlocksMainNotFound'))
add('not-found-saved', one('BlocksMainNotFound', { content: defaults('BlocksMainNotFound').content, align: 'start' }))
const grid = (name: string, props: Record<string, unknown>, posts = cardArticles(3)) => add(`post-grid-${name}`, of('BlocksPostGrid', { resolved: posts, ...props }))
grid('default', {})
grid('two', { columns: 2, phoneColumns: 2 })
grid('four-text', { columns: '4', phoneColumns: '2' })
grid('one', { columns: 1 })
grid('odd', { columns: 'x', phoneColumns: 7 })
grid('no-pictures', { showPictures: false })
grid('no-dates', { showDates: false, columns: 6 })
grid('all-pictures', { columns: 5 }, cardArticles(4, 'all'))
grid('plain', {}, cardArticles(2, 'none'))
grid('empty', {}, [])
grid('boxed', { width: 'fit', padding: { top: 8, bottom: 0, left: 0, right: 0 } })

// ---- Product grids off a product page ----
const gridCard = () => ((defaults('BlocksRelatedProducts').content as Item[])[1]!.props.content as Item[])
for (const source of ['related', 'recommended', 'closest', 'recent', 'picked'])
  add(`grid-${source}`, of('BlocksProductGrid', { source, products: 'a, b', limit: 3, content: gridCard() }))

// ---- Collection card ----
const card = (name: string, props: Record<string, unknown>, resolved: unknown) => add(`collection-card-${name}`, of('BlocksCollectionCard', { collectionHandle: 'x', resolved, ...props }))
card('below', {}, collectionOf(2))
card('below-variants', { ratio: 'square' }, collectionOf(1))
card('below-nopic', { ratio: 'landscape', showCount: false }, collectionOf(3, false))
card('overlay', { textPosition: 'overlay' }, collectionOf(5))
card('overlay-nopic', { textPosition: 'overlay', ratio: 'tall' }, collectionOf(6, false))
card('overlay-nocount', { textPosition: 'overlay', showCount: false, ratio: 'odd' }, collectionOf(7))
card('none', {}, null)
add('collection-card-fallback', of('BlocksCollectionCard', { fallback: 2 }))

// ---- Cart and delivery blocks off their pages: nothing ----
for (const type of ['BlocksCartLines', 'BlocksCartNote', 'BlocksCartSummary', 'BlocksCheckoutButton', 'BlocksFreeShipping', 'BlocksDeliveryEstimate'])
  add(`off-page-${type}`, one('BlocksGroup', { ...defaults('BlocksGroup'), content: [one(type, defaults(type))] }))

// ---- Predictive search ----
add('predictive', of('BlocksPredictiveSearch'))
add('predictive-own', of('BlocksPredictiveSearch', { placeholder: 'Find <it> & more', limit: 3 }))
add('predictive-blank', of('BlocksPredictiveSearch', { placeholder: '', limit: 0, width: 'fill' }))

// ---- Description, inside a Product block ----
const para = (text: string, format = 0) => ({ type: 'paragraph', children: [{ type: 'text', text, format, detail: 0, mode: 'normal', style: '' }] })
const doc = (...children: unknown[]) => ({ root: { type: 'root', children } })
const long = 'A long line about the pad & its "cloth" <surface>, which goes on so that the description passes the cut. '.repeat(4)
function detailWith(description: unknown) {
  const variant = { id: 'v-one', title: 'Default', sku: null, barcode: null, pricePaise: 499900, mrpPaise: null, available: 3, purchasable: true, optionValueIds: [], imageUrl: null, imageUrls: [], preorder: false, preorderRoom: null }
  return { id: 'p-d', handle: 'desc', title: 'Desc', description, vendor: 'Brand', productType: 'Pad', launchAt: null, preorder: null, fields: {}, images: [], options: [], variants: [variant] }
}
const described = (name: string, description: unknown, props: Record<string, unknown> = {}) => {
  const leaf = one('BlocksProductDescription', { ...defaults('BlocksProductDescription'), ...props })
  add(`description-${name}`, one('BlocksMainProduct', { ...defaults('BlocksMainProduct'), content: [leaf] }), { pageProduct: detailWith(description) })
}
// In a Product block the description is never drawn (`KitProduct` drops it).
add('description-chosen', one('KitProduct', { id: 'kpd', productHandle: 'desc', content: [one('BlocksProductDescription', { clamp: true })] }), {
  inject: { kpd: { resolved: { product: detailWith({ root: { type: 'root', children: [para('Text')] } }), notify: null } } },
})
described('short', doc(para('Short & sweet.'), para('Second <line>.', 1)))
described('short-clamp', doc(para('Short & sweet.')), { clamp: true })
described('long', doc(para(long), para('Tail.')))
described('long-clamp', doc(para(long), para('Tail.')), { clamp: true })
described('plain-text', 'Just text & more', { clamp: true })
described('none', null)
described('empty-root', doc())

// ---- Delivery estimate, on a product page ----
const delivered = (name: string, props: Record<string, unknown>) =>
  add(`delivery-${name}`, one('BlocksMainProduct', { ...defaults('BlocksMainProduct'), content: [of('BlocksDeliveryEstimate', props)] }), { pageProduct: detailWith(null) })
delivered('default', {})
delivered('own', { heading: 'When does it <arrive> & "how"' })
delivered('blank', { heading: '' })
delivered('auto', { width: 'auto', align: 'center' })

writeFileSync(out, JSON.stringify(cases.map((c) => ({ ...c, html: draw(c.item, c.meta) })), null, 1))
console.log(`${cases.length} cases`)
