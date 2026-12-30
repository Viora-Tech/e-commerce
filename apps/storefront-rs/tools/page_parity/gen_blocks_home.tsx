/**
 * Exact-HTML cases for the Blocks kit blocks of the "Waimers native v2" home page and About page
 * (Rust `blocks/home.rs`): each case is a stored block (a whole section of `home..json` or
 * `page.about.json`, or one block), the props `resolveData` adds per block id (`inject`, the same
 * JSON the Rust loaders put in `Content::inject`), whether the page loads slides later
 * (`metadata.loadLater`, set on the home and plain pages), and React's `renderToString` of
 * `renderBlock` over the real `createBlocksConfig` components.
 *
 * Bun finds React from the importing file's folder, so run a copy that sits in packages/blocks
 * (imports pointed at `./src/`), with that package's node_modules installed:
 *
 *   sed 's#../../../../packages/blocks/src/#./src/#' <this file> > packages/blocks/gen-blocks-home.tsx
 *   cd packages/blocks && bun --no-env-file gen-blocks-home.tsx <out.json> <templates dir>
 *
 * `<templates dir>` holds `home..json` and `page.about.json` (the theme's
 * `theme_template.sections`, read-only from the local database).
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { renderToString } from 'react-dom/server'
import { createBlocksConfig } from '../../../../packages/blocks/src/puck-config'
import { renderBlock } from '../../../../packages/blocks/src/slots'

const [out, dir] = process.argv.slice(2)
if (!out || !dir) throw new Error('usage: gen_blocks_home.tsx <out.json> <templates dir>')

const config = createBlocksConfig(async () => [], {} as never, [], new Set<string>())
const components = config.components as never

type Item = Record<string, unknown> & { type: string; props: Record<string, unknown> }
type Meta = { inject?: Record<string, Record<string, unknown>>; later?: boolean; grids?: Record<string, unknown[]> }

/** Puts each block's resolved props in place, as `resolveAllData` does. */
function withResolved(item: Item, meta: Meta): Item {
  const props = { ...item.props }
  const extra = meta.inject?.[String(props.id ?? '')]
  if (extra) Object.assign(props, extra)
  // KitTabs' own resolveData (labels from the Tab blocks, rows on a phone): synchronous.
  if (item.type === 'KitTabs') {
    const tabs = (components as unknown as Record<string, { resolveData?: (a: { props: unknown }, b: unknown) => { props: Record<string, unknown> } }>).KitTabs
    if (tabs?.resolveData) Object.assign(props, tabs.resolveData({ props }, { changed: {}, metadata: {} }).props)
  }
  const grid = meta.grids?.[String(props.id ?? '')]
  if (item.type === 'BlocksProductGrid' && grid)
    Object.assign(props, { resolved: grid, hasCard: Array.isArray(props.content) && props.content.length > 0 })
  if (item.type === 'BlocksProductCard' && grid) Object.assign(props, { resolved: grid[0] ?? null })
  for (const [k, v] of Object.entries(props))
    if (Array.isArray(v) && v.every((c) => c && typeof c === 'object' && 'type' in c && 'props' in c))
      props[k] = v.map((c) => withResolved(c as Item, meta))
  return { ...item, props }
}

function draw(item: Item, meta: Meta): string {
  const metadata = { loadLater: meta.later ? async () => ({}) : undefined }
  const puck = { metadata, isEditing: false, renderDropZone: () => null, dragRef: null }
  return renderToString(renderBlock(withResolved(item, meta) as never, components, puck) as never)
}

const tpl = (name: string) =>
  (JSON.parse(readFileSync(join(dir, name), 'utf8')) as { content: Item[] }).content

const home = tpl('home..json')
const about = tpl('page.about.json')

/** Every block of a tree, depth first. */
function blocksOf(value: unknown, found: Item[] = []): Item[] {
  if (Array.isArray(value)) for (const v of value) blocksOf(v, found)
  else if (value && typeof value === 'object') {
    const o = value as Item
    if (typeof o.type === 'string' && o.props && typeof o.props === 'object') found.push(o)
    for (const v of Object.values(o)) blocksOf(v, found)
  }
  return found
}

const variants = {
  '320': { avif: '/m/a-w320.avif', webp: '/m/a-w320.webp' },
  '640': { avif: '/m/a-w640.avif', webp: '/m/a-w640.webp' },
  '1920': { avif: '/m/a-w1920.avif', webp: '/m/a-w1920.webp' },
}
const shown = (n: number, num: string) => ({
  href: `/blogs/notes/s${n}`,
  title: `Series post ${n} & "more"`,
  excerpt:
    n === 2
      ? 'A rather long excerpt that goes on and on so that the letters limit cuts it somewhere in the middle of a word.'
      : `Short ${n}`,
  blogTitle: 'Notes',
  dateLabel: '1 Dec 2026',
  number: num,
})

/** Published reviews as `storeWidgetReviews` gives them (`StoreReviewCard`). */
function storeReviews(k: number) {
  return Array.from({ length: k }, (_, i) => ({
    id: `r${i}`,
    rating: 5 - (i % 3),
    title: i % 4 === 3 ? '' : `Review <${i}> & "more"`,
    body: `Body of review ${i}. It's great & fast.`,
    name: i === 2 ? 'Customer' : `Ä${i}name S.`,
    verified: i % 2 === 0,
    createdAt: '2026-12-01T10:00:00.000Z',
    product: i % 3 === 1 ? null : { title: `Product ${i} & co`, handle: `product-${i}` },
    photos: i % 2 === 0 ? [`/m/rv${i}-w1280.webp`, `/m/rv${i}b.webp`] : [],
    photoSets: i % 2 === 0 ? (i === 0 ? ['/m/rv0-w640.webp 640w, /m/rv0-w1280.webp 1280w', undefined] : [undefined, undefined]) : [],
  }))
}

/** A product as `getProductByHandle` gives it (`ProductDetail`), in four shapes: colours with
 * their own pictures and one sold out (0), all sold out (1), one variant without pictures (2), a
 * pre-order with sizes (3). The Rust test reads the same JSON as its load's product. */
function detail(shape: number, handle = `chosen-${shape}`) {
  const pic = (n: number, extra: Record<string, unknown> = {}) => ({
    url: `/m/${handle}-${n}.jpg`,
    alt: n === 2 ? `Angle ${n} & "more"` : null,
    contentType: 'image/jpeg',
    variants: n % 2 ? { '320': { avif: `/m/${handle}-${n}-w320.avif`, webp: `/m/${handle}-${n}-w320.webp` }, '1200': { avif: `/m/${handle}-${n}-w1200.avif`, webp: `/m/${handle}-${n}-w1200.webp` } } : null,
    width: n === 3 ? 2400 : null,
    ...extra,
  })
  const variant = (id: string, values: string[], extra: Record<string, unknown> = {}) => ({
    id, title: values.join(' / '), sku: null, barcode: null, pricePaise: 499900, mrpPaise: null, available: 5, purchasable: true,
    optionValueIds: values, imageUrl: null, imageUrls: [] as string[], preorder: false, preorderRoom: null, ...extra,
  })
  const base = { id: `p-${handle}`, handle, title: `Chosen ${shape} & "co"`, description: null, vendor: 'Brand', productType: 'Pad', launchAt: null, preorder: null, fields: {} }
  if (shape === 1)
    return { ...base, images: [pic(1), pic(2)], options: [{ id: 'o-size', name: 'Size', values: [{ id: 's-m', value: 'M' }, { id: 's-l', value: 'L' }] }],
      variants: [variant('v-m', ['s-m'], { available: 0, purchasable: false }), variant('v-l', ['s-l'], { available: 0, purchasable: false })] }
  if (shape === 2) return { ...base, images: [], options: [], variants: [variant('v-one', [], { mrpPaise: 599900, available: 3 })] }
  if (shape === 3)
    return { ...base, preorder: { enabled: true, buttonLabel: 'Pre-order now', shipDate: null, note: null, depositPreview: null, badgeText: null, preorderPricePaise: null, colours: null },
      images: [pic(1), pic(2), pic(3)], options: [{ id: 'o-size', name: 'Size', values: [{ id: 's-s', value: 'S' }, { id: 's-xl', value: 'XL' }] }, { id: 'o-col', name: 'Colour', values: [{ id: 'c-navy', value: 'Navy Blue' }, { id: 'c-odd', value: 'Ödd' }] }],
      variants: [variant('v-s', ['s-s', 'c-navy'], { available: 0, preorder: true, preorderRoom: 4 }), variant('v-xl', ['s-xl', 'c-odd'], { available: 2 }), variant('v-s-odd', ['s-s', 'c-odd'], { available: 0, purchasable: false })] }
  return { ...base, images: [pic(1), pic(2), pic(3), { ...pic(4), url: `/m/${handle}-4.mp4`, contentType: 'video/mp4' }],
    options: [{ id: 'o-col', name: 'Colour', values: [{ id: 'c-black', value: 'Black' }, { id: 'c-white', value: 'White' }, { id: 'c-red', value: 'Red' }] }],
    variants: [
      variant('v-black', ['c-black'], { available: 0, purchasable: false, imageUrl: `/m/${handle}-2.jpg`, imageUrls: [`/m/${handle}-2.jpg`] }),
      variant('v-white', ['c-white'], { mrpPaise: 599900, imageUrl: `/m/${handle}-3.jpg`, imageUrls: [`/m/${handle}-3.jpg`, `/m/${handle}-1.jpg`] }),
      variant('v-red', ['c-red'], { pricePaise: 519900, available: 1200 }),
    ] }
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

/** The collection grids' products (`gridProducts`), by block id. */
function gridsFor(items: Item[]): Record<string, unknown[]> {
  const grids: Record<string, unknown[]> = {}
  let n = 0
  for (const b of blocksOf(items))
    if (b.type === 'BlocksProductGrid' && (b.props.source ?? 'collection') === 'collection') {
      n += 1
      grids[String(b.props.id)] = cardProducts(n === 2 ? 0 : 3 + n, n)
    } else if (b.type === 'BlocksProductCard' && typeof b.props.productHandle === 'string' && b.props.productHandle.trim()) {
      // A card with its own product: the one found (`loadProduct`).
      n += 1
      grids[String(b.props.id)] = cardProducts(1, n)
    }
  return grids
}

/** What the loaders hand each block of the real templates. */
function injectFor(items: Item[]): Record<string, Record<string, unknown>> {
  const inject: Record<string, Record<string, unknown>> = {}
  let n = 0
  for (const b of blocksOf(items)) {
    const id = String(b.props.id ?? '')
    n += 1
    if (b.type === 'KitTile') {
      const own = (b.props.image as { url?: string } | undefined)?.url
      inject[id] = { resolved: own ? null : n % 2 ? { url: `/m/tile-${n}.jpg`, alt: null } : { url: `/m/tile-${n}.jpg`, alt: 'Tile', variants } }
    }
    if (b.type === 'KitBrandTile')
      inject[id] = {
        resolved: n % 3 === 0 ? { title: `Brand ${n}`, picture: null } : { title: `Brand ${n} & co`, picture: { url: `/m/brand-${n}.png`, alt: null, ...(n % 2 ? { variants } : {}) } },
      }
    if (b.type === 'KitPosts') inject[id] = { resolved: [shown(1, '01'), shown(2, '02'), shown(3, '10'), shown(4, '')] }
    if (b.type === 'KitStockCount') inject[id] = { total: 40 + n }
    if (b.type === 'KitProduct')
      inject[id] = {
        resolved: typeof b.props.productHandle === 'string' && b.props.productHandle.trim() ? { product: detail(n % 4, String(b.props.productHandle)), notify: null } : null,
      }
    if (b.type === 'KitOrbitItem') {
      const p = cardProducts(1, n)[0]
      inject[id] = { resolved: n % 7 === 3 ? null : { handle: p.handle, title: p.title, images: n % 2 ? p.images.map((im) => ({ ...im, variants })) : p.images } }
    }
    // The Reviews app's published reviews (`loadReviews`), as the Rust loader hands them.
    if (b.type === 'KitReviewCards') inject[id] = { reviews: storeReviews(6) }
    if (b.type === 'KitReviewPhotos') inject[id] = { reviews: storeReviews(4).filter((r) => r.photos.length) }
    if (b.type === 'KitReviewers') inject[id] = { reviews: storeReviews(6), total: 1234 }
    if (b.type === 'KitRating' && b.props.source !== 'fixed') inject[id] = { rating: 4.7, count: 1234 }
  }
  return inject
}

const one = (type: string, props: Record<string, unknown>, content?: Item[]): Item => ({
  type,
  props: { id: `${type}-t`, ...props, ...(content ? { content } : {}) },
})
const text = (body: string) => one('BlocksText', { id: `t-${body.length}`, body: `<p>${body}</p>` })
const heading = (t: string) => one('BlocksHeading', { id: `h-${t.length}`, text: t, size: 'h3' })

const cases: { name: string; item: Item; meta: Meta }[] = []
const add = (name: string, item: Item, meta: Meta = {}) => cases.push({ name, item, meta })

const homeInject = injectFor(home)
const homeGrids = gridsFor(home)
home.forEach((s, i) => add(`home-${i}`, s, { inject: homeInject, later: true, grids: homeGrids }))
const aboutInject = injectFor(about)
about.forEach((s, i) => add(`about-${i}`, s, { inject: aboutInject, later: true, grids: gridsFor(about) }))

// ---- Badge ----
for (const variant of ['default', 'secondary', 'outline', 'pill', 'neutral', 'success', 'accent', 'nope'])
  add(`badge-${variant}`, one('BlocksBadge', { text: `Badge <${variant}>`, variant }))
add('badge-blank', one('BlocksBadge', { text: '  ' }))
add('badge-padded', one('BlocksBadge', { text: 'New', padding: { top: 8, bottom: 0, left: 4, right: 0 }, alignment: 'center' }))

// ---- Image ----
const img = (extra: Record<string, unknown> = {}) => ({ url: '/m/pic.jpg', alt: 'A "pic"', ...extra })
add('image-auto', one('BlocksImage', { image: img() }))
add('image-square-link', one('BlocksImage', { image: img({ variants }), ratio: 'square', href: '/collections/all' }))
add('image-contain-none', one('BlocksImage', { image: img({ variants, width: 2400 }), ratio: 'wide', fit: 'contain', radius: 'none' }))
add('image-logo', one('BlocksImage', { image: img(), height: 28, quiet: true, width: 'fit' }))
add('image-logo-big', one('BlocksImage', { image: img({ variants }), height: 900 }))
add('image-panel', one('BlocksImage', { image: img(), ratio: 'panel' }))
add('image-empty', one('BlocksImage', { image: { url: '', alt: '' } }))
add('image-bad-link', one('BlocksImage', { image: img(), href: 'javascript:alert(1)' }))
add('image-sizes', one('BlocksImage', { image: img({ variants }), sizes: '50vw', ratio: 'portrait' }))
add('image-phone', one('BlocksImage', { image: img({ variants }), phoneImage: { url: '/m/phone.jpg', alt: 'Phone' }, ratio: 'square' }))
add('image-phone-variants', one('BlocksImage', { image: img(), phoneImage: { url: '/m/phone.jpg', alt: null, variants, width: 4000 }, sizes: '90vw' }))
add('image-phone-both', one('BlocksImage', { image: img({ variants, width: 2400 }), phoneImage: { url: '/m/phone.jpg', variants }, href: '/x' }))
add('image-phone-blank', one('BlocksImage', { image: img(), phoneImage: { url: '', alt: '' } }))
add('image-priority', one('BlocksImage', { image: img({ variants }), priority: true, fit: 'contain' }))
add('image-priority-plain', one('BlocksImage', { image: img(), priority: true, height: 40 }))
add('image-priority-phone', one('BlocksImage', { image: img(), priority: true, phoneImage: { url: '/m/p.webp', alt: '' } }))
add('image-priority-hash', one('BlocksImage', { image: img({ variants, thumbhash: 'YJqGPQw7sFlslqhFafSE+Q6oJ1h2iHB2Rw' }), priority: true }))

// ---- Slide ----
const slideKids = [heading('Slide title'), text('Slide words')]
add('slide-panel', one('BlocksSlide', { image: img() }, slideKids))
add('slide-panel-bare', one('BlocksSlide', { height: 'large' }, slideKids))
add('slide-panel-small', one('BlocksSlide', { image: { url: '', alt: '' }, height: 'small', overlay: 70 }, slideKids))
const film = (extra: Record<string, unknown>) =>
  one('BlocksSlide', { look: 'film', image: img({ variants }), video: 'https://cdn.example/v.mp4', overlay: 45, ...extra }, slideKids)
add('film-video', film({ showPoster: true, mobileVideo: 'https://cdn.example/v-phone.mp4', hiddenTitle: 'Waimers', pinLast: true }))
add('film-video-later', film({ showPoster: true, posterLater: true, align: 'center' }))
add('film-video-no-poster', film({ align: 'right', overlay: 120 }))
add('film-whole', film({ whole: true, toEnd: true, showPoster: true }))
add('film-picture', film({ video: '' }))
add('film-picture-plain', film({ video: '', image: img() }))
add('film-nothing', film({ video: 'ftp://x', image: { url: '', alt: '' } }))

// ---- Headline ----
add('headline', one('KitHeadline', { text: 'Find your perfect [match] now', words: 'mouse| glasspad |keyboard', size: 'big' }))
add('headline-medium', one('KitHeadline', { text: 'No marks <here>', words: '', size: 'medium' }))
add('headline-look', one('KitHeadline', { text: '[Only]', words: '', look: 'tightLarge' }))
add('headline-empty', one('KitHeadline', { text: '  ', words: 'a' }))
add('headline-default', one('KitHeadline', {}))

// ---- Mosaic and Tile ----
const tileKids = [heading('MICE')]
const tile = (extra: Record<string, unknown>) =>
  one('KitTile', { content: tileKids, size: 'small', collection: '', link: '', image: { url: '', alt: '' }, video: '', mobileVideo: '', fit: 'cover', shade: 'dark', bigTitle: true, onHover: false, ...extra })
add('tile-own', tile({ image: img(), link: '/collections/mice' }))
add('tile-resolved', tile({ collection: 'mice', size: 'large', resolved: { url: '/m/r.jpg', alt: 'R', variants } }))
add('tile-video', tile({ collection: 'mice', size: 'tall', video: 'https://cdn.example/t.mp4', mobileVideo: 'https://cdn.example/t-m.mp4', resolved: null }))
add('tile-video-still', tile({ size: 'wide', video: 'https://cdn.example/t.mp4', image: img(), shade: 'light', onHover: true, bigTitle: false, fit: 'whole' }))
add('tile-plain', tile({ shade: 'none', content: [] }))
add('mosaic', one('KitMosaic', { rowHeight: 2000, gap: 8 }, [tile({ image: img() }), tile({ size: 'wide' })]))
add('mosaic-default', one('KitMosaic', {}))

// ---- Brand tile ----
add('brand-own', one('KitBrandTile', { collection: 'pulsar', image: { url: '/m/own.png', alt: 'x' }, name: '', link: '', resolved: { title: 'Pulsar', picture: null } }))
add('brand-resolved', one('KitBrandTile', { collection: 'atk', name: ' ATK ', link: '/pages/atk', resolved: { title: 'ATK Gear', picture: { url: '/m/atk.jpg', alt: null, variants } } }))
add('brand-none', one('KitBrandTile', { collection: 'x', resolved: { title: 'X', picture: null } }))
add('brand-no-link', one('KitBrandTile', { collection: '', image: { url: '/m/own.png', alt: '' }, name: 'Solo', resolved: null }))

// ---- Panels ----
const panel = (extra: Record<string, unknown>) =>
  one('KitPanel', { content: [heading('Mice'), text('Shop')], image: img(), link: '/collections/mice', shade: true, justify: 'between', padding: 20, gap: 8, ...extra })
add('panels', one('KitPanels', { minHeight: 700, maxHeight: 500, phoneHeight: 2000, gap: 200, grow: 12 }, [panel({}), panel({ link: '', image: { url: '', alt: '' }, shade: false, justify: 'end', padding: 500 })]))
add('panels-default', one('KitPanels', { content: [] }))
add('panel-variants', panel({ image: img({ variants }), padding: 'x', gap: 3.3 }))

// ---- Carousel ----
const slides = (k: number) => Array.from({ length: k }, (_, i) => one('BlocksGroup', { id: `g${i}` }, [text(`Slide ${i}`)]))
add('carousel-over', one('KitCarousel', { perView: 3, perViewPhone: 2, gap: 24, dots: true }, slides(4)))
add('carousel-over-later', one('KitCarousel', { perView: 3, perViewPhone: 2, gap: 24, dots: true }, slides(4)), { later: true })
add('carousel-below', one('KitCarousel', { perView: 1, perViewPhone: 1, controls: 'below', dots: true, autoplay: true }, slides(3)))
add('carousel-below-corner', one('KitCarousel', { perView: 2, controls: 'below', corner: true, arrows: false, dots: true }, slides(3)))
add('carousel-film', one('KitCarousel', { perView: 1, controls: 'film', screen: true, scrollCue: 'Scroll' }, slides(2)), { later: true })
add('carousel-film-corner', one('KitCarousel', { perView: 9, perViewPhone: 0, gap: 'x', controls: 'film', corner: true, screen: true }, slides(2)))
add('carousel-film-plain', one('KitCarousel', { controls: 'film', interval: 99 }, slides(2)))
add('carousel-later-products', one('KitCarousel', { perView: 1, perViewPhone: 1, controls: 'below' }, [
  one('BlocksGroup', { id: 'p0' }, [one('BlocksProductGrid', { id: 'pg0' })]),
  one('BlocksGroup', { id: 'p1' }, [one('BlocksProductGrid', { id: 'pg1' })]),
  one('KitProduct', { id: 'kp2', productHandle: 'x', resolved: null }),
  one('BlocksGroup', { id: 'p3' }, [text('plain')]),
]), { later: true })
add('slide-number', one('KitSlideNumber', {}))

// ---- Tabs heading ----
add('tabs-heading', one('KitTabsHeading', { text: 'Shop the range', look: 'tight', alignment: 'left' }))
add('tabs-heading-plain', one('KitTabsHeading', { text: 'Range & more' }))
add('tabs-heading-empty', one('KitTabsHeading', { text: '' }))

// ---- Countdown ----
for (const look of ['text', 'boxes', 'tiles', 'strip'])
  add(`countdown-${look}`, one('KitCountdown', { look, before: 'Order in {time} & get it', after: 'Done' }))
add('countdown-default', one('KitCountdown', {}))
add('countdown-deadline', one('KitCountdown', { mode: 'deadline', deadline: '2020-01-01T00:00+05:30', after: '' }))

// ---- Social post ----
add('social', one('KitSocialPost', { image: { url: '/m/s.jpg', alt: 'S' }, caption: ' Caption & co ', link: 'https://www.instagram.com/p/x/', network: 'instagram', lift: true }))
add('social-plain', one('KitSocialPost', { image: { url: '/m/s.jpg', alt: 'Alt' }, caption: '', link: '', network: 'whatsapp' }))
add('social-none', one('KitSocialPost', { image: { url: '', alt: '' } }))

// ---- Posts ----
const pieces = [
  one('KitPostText', { id: 'pt1', shows: 'label', words: '' }),
  one('KitPostText', { id: 'pt2', shows: 'title' }),
  one('KitPostText', { id: 'pt3', shows: 'excerpt', letters: 20 }),
  one('KitPostText', { id: 'pt4', shows: 'date' }),
  one('KitPostText', { id: 'pt5', shows: 'more', words: '' }),
  one('KitPostText', { id: 'pt6', shows: 'more', words: 'Read on' }),
]
const card = (raised: boolean) => one('KitPostCard', { raised }, pieces)
add('posts', one('KitPosts', { columns: 3, gap: 200, resolved: [shown(1, '01'), shown(2, '')] }, [card(false)]))
add('posts-raised', one('KitPosts', { columns: 9, gap: 12, resolved: [shown(3, '03')] }, [card(true)]))
add('posts-empty', one('KitPosts', { resolved: [] }, [card(false)]))
add('posts-default', one('KitPosts', { resolved: [shown(1, '')] }))
add('post-text-outside', one('KitPostText', { shows: 'title' }))

// ---- Stock count ----
add('stock-tile', one('KitStockCount', { icon: 'storeFilled', tile: true, total: 85 }))
add('stock-icon', one('KitStockCount', { icon: 'box', collection: 'mice pads', counts: 'all', strong: false, total: 12, text: '' }))
add('stock-plain', one('KitStockCount', { icon: '', link: false, total: 3, text: '{count} of {count}' }))
add('stock-zero', one('KitStockCount', { total: 0 }))
add('stock-no-collection', one('KitStockCount', { collection: '', total: 5 }))

// ---- Photos ----
const photo = (n: number, alt = '') => ({ photo: { url: `/m/ph${n}.jpg`, alt, ...(n === 1 ? { variants, width: 6240 } : {}) } })
add('photos-even', one('KitPhotos', { layout: 'even', photos: [photo(1, 'First'), photo(2), { photo: { url: '', alt: '' } }] }))
add('photos-one', one('KitPhotos', { photos: [photo(3, ' Alt ')] }))
add('photos-none', one('KitPhotos', { photos: [] }))

// ---- Orbit, Unboxing, Product pieces ----
const place = (id: string, resolved: unknown) => one('KitOrbitItem', { id, resolved })
const pp = cardProducts(3)
add('orbit', one('KitOrbit', { seconds: 5, phoneGrid: true }, [place('o1', { handle: pp[0]?.handle, title: pp[0]?.title, images: pp[0]?.images }), place('o2', null), text('Middle')]))
add('orbit-plain', one('KitOrbit', { seconds: 'x' }, [place('o3', { handle: 'h', title: 'T & t', images: [{ url: '/m/o.jpg', alt: '', variants }] })]))
add('orbit-item-none', place('o4', { handle: 'h', title: 'T', images: [] }))
add('unbox', one('KitUnbox', { length: 9 }, [text('Before'), one('KitUnboxBox', { id: 'ub1', tag: ' Gift & more ', mark: { url: '/m/mark.png', alt: 'x' }, grey: true }, []), text('After')]))
add('unbox-plain', one('KitUnbox', { length: 0 }, [one('KitUnboxBox', { id: 'ub2', ribbon: false, tag: '' }, [])]))
add('product-none', one('KitProduct', { productHandle: '', resolved: null }, [text('x')]))
add('product-picture-alone', one('KitProductPicture', {}))
add('trust-alone', one('KitProductTrust', {}))
add('trust-alone-ask', one('KitProductTrust', { tiles: [{ icon: 'truck', label: 'Ships today' }, { icon: 'payment', label: 'Secure & "safe"' }], askLabel: 'Ask', askNumber: '98765', askMessage: 'About [product]:' }))
add('trust-alone-empty', one('KitProductTrust', { tiles: [], askLabel: '' }))
add('folds-alone', one('KitProductFolds', {}))
add('folds-alone-rows', one('KitProductFolds', { rows: [{ title: 'Care & use', field: 'care', text: '<p>Wipe <em>gently</em> & dry</p>' }, { title: '', field: '', text: '<p>No title</p>' }, { title: 'Specification', field: 'specification', text: '' }], specLines: 'weight | Weight' }))
add('product-link-alone', one('KitProductLink', {}))
const gridCard = one('BlocksProductCard', { id: 'gc', gap: 0, even: true, boxed: true, ratio: 'square', layout: 'below', radius: 'theme', productHandle: '' }, [
  one('BlocksCardImage', { id: 'gci' }),
  one('BlocksCardTitle', { id: 'gct' }),
  one('BlocksCardPrice', { id: 'gcp' }),
])
add('grid-collection', one('BlocksProductGrid', { id: 'gcol', source: 'collection', collectionHandle: 'mice', limit: 8, columns: 4, phoneColumns: '2', gap: 16, rowGap: 0, phoneGap: 8, layout: 'grid', evenRows: false }, [gridCard]), { grids: { gcol: cardProducts(5) } })
for (const layout of ['row', 'carousel'])
  for (const columns of [2, 4, 6])
    add(`grid-${layout}-${columns}`, one('BlocksProductGrid', { id: `g${layout}${columns}`, source: 'collection', collectionHandle: 'mice', limit: 8, columns, phoneColumns: columns === 2 ? '1' : 'carousel', gap: 20, rowGap: 12, evenRows: true, numbered: true, layout }, [gridCard]), { grids: { [`g${layout}${columns}`]: cardProducts(4) } })
// A later piece (`?_later=`) is the block drawn on its own without later loading.
home.forEach((s, i) => {
  if (/"Kit(Tabs|Carousel)"/.test(JSON.stringify(s))) add(`home-piece-${i}`, s, { inject: homeInject, grids: homeGrids })
})
add('card-own', one('BlocksProductCard', { id: 'cown', productHandle: 'x', ratio: 'portrait', radius: 'theme', layout: 'over', gap: 8, even: true }, gridCard.props.content as Item[]), { grids: { cown: cardProducts(1, 7) } })
add('card-own-none', one('BlocksProductCard', { id: 'cown2', productHandle: 'x', ratio: 'square', radius: 'theme', layout: 'below' }, []), { grids: { cown2: [] } })
add('grid-collection-empty', one('BlocksProductGrid', { id: 'gcol2', collectionHandle: '' }, [gridCard]), { grids: { gcol2: [] } })

// ---- Product with a chosen product ----
const chosenOf = (shape: number, id: string) => ({ inject: { [id]: { resolved: { product: detail(shape), notify: null } } } })
const kp = (id: string, kids: Item[]) => one('KitProduct', { id, productHandle: 'x' }, kids)
const leaf = (type: string, props: Record<string, unknown> = {}) => one(type, { id: `${type}-${JSON.stringify(props).length}`, ...props })
const looks: [string, Item[]][] = [
  ['framed', [leaf('BlocksProductGallery', { framed: true, ratio: 'wide' }), leaf('BlocksProductTitle', { size: 'tight', level: 'h2' }), leaf('BlocksProductPrice', { plain: true, showSaving: false, showTaxNote: false }), leaf('BlocksVariantPicker', { look: 'swatches', fine: true }), leaf('BlocksBuyButtons', { addStyle: 'raised', showBuyNow: false, showNotify: true }), leaf('BlocksProductShare', { plain: true })]],
  ['plain', [leaf('BlocksProductGallery', {}), leaf('BlocksVariantPicker', {}), leaf('BlocksBuyButtons', {}), leaf('BlocksProductShare', { label: '' }), leaf('BlocksStockNote', {}), leaf('BlocksProductRating', {})]],
  ['stacked', [leaf('BlocksProductGallery', { layout: 'stacked', ratio: 'natural', zoom: false }), leaf('BlocksVariantPicker', { fine: true }), leaf('BlocksBuyButtons', { addStyle: 'dark', showQuantity: false })]],
  ['portrait', [leaf('BlocksProductGallery', { ratio: 'portrait', framed: true, zoom: false }), leaf('BlocksVariantPicker', { look: 'swatches' }), leaf('BlocksBuyButtons', { addStyle: 'default' }), leaf('BlocksProductShare', { label: 'Tell <friends>', plain: false, padding: { top: 8, bottom: 0, left: 0, right: 0 } })]],
  ['dropdown', [leaf('BlocksVariantPicker', { look: 'dropdown' }), leaf('BlocksBuyButtons', { addStyle: 'outline', showBuyNow: true })]],
  ['stock', [leaf('KitProductStock', {}), leaf('KitProductStock', { threshold: 3 }), leaf('KitProductStock', { threshold: 'x' }), leaf('KitProductEmi', {}), leaf('KitProductUpi', { note: 'Save <more>' }), leaf('KitProductSpecs', {}), leaf('BlocksVariantPicker', {})]],
  ['trust', [leaf('KitProductTrust', {}), leaf('KitProductTrust', { tiles: [{ icon: 'truck', label: 'Ships within 2 days' }, { icon: 'nope', label: 'Dispatch & "care"' }, { icon: 'guaranteed', label: ' ' }], askLabel: 'Ask <us>', askNumber: '+91 98765 43210', askMessage: 'Hi about [product] & more' }), leaf('KitProductFolds', {}), leaf('KitProductFolds', { rows: [{ title: 'Specification', field: 'specification', text: '<p>Spec & "words"</p>' }, { title: 'Care', field: 'care', text: '<p>Wipe <strong>gently</strong></p>' }, { title: 'Empty', field: '', text: '' }], policies: false })]],
  ['pieces', [leaf('KitProductPicture', {}), leaf('KitProductPicture', { ratio: 'wide', ground: false, second: false }), leaf('KitProductLink', { variant: 'raised', phoneFull: true }), leaf('KitProductLink', { label: '' })]],
]
for (const [name, kids] of looks)
  for (const shape of [0, 1, 2, 3]) add(`kp-${name}-${shape}`, kp(`kp-${name}-${shape}`, kids), chosenOf(shape, `kp-${name}-${shape}`))
add('kp-in-group', kp('kpg', [one('BlocksGroup', { id: 'kpg-g', direction: 'row' }, [leaf('BlocksProductTitle', {}), leaf('BlocksProductPrice', {})])]), chosenOf(0, 'kpg'))

// ---- Reviews ----
const withReviews = (type: string, props: Record<string, unknown>, k = 5) => one(type, { reviews: storeReviews(k), ...props })
for (const size of ['small', 'big', 'huge', 'large'])
  for (const center of [false, true])
    add(`rating-${size}-${center ? 'c' : 'l'}`, one('KitRating', { size, alignment: center ? 'center' : 'left', rating: 4.66, count: 123456 }))
add('rating-one', one('KitRating', { rating: 3.25, count: 1, showNumber: false }))
add('rating-text', one('KitRating', { rating: 5, count: 42, countText: 'Loved by [count] players & more' }))
add('rating-nocount', one('KitRating', { rating: 4.8, count: 0 }))
add('rating-zero', one('KitRating', { rating: 0, count: 9 }))
add('rating-big-plain', one('KitRating', { size: 'big', rating: 2.74, count: 3, showNumber: false, showCount: false }))
for (const part of ['number', 'stars', 'all'])
  add(`rating-huge-${part}`, one('KitRating', { size: 'huge', part, rating: 4.9, count: 77, countText: 'From [count] reviews' }))
add('rating-huge-nonumber', one('KitRating', { size: 'huge', rating: 4.9, count: 0, showNumber: false }))
add('cards-grid', withReviews('KitReviewCards', { showPhoto: true }))
add('cards-grid-2', withReviews('KitReviewCards', { columns: 2, showProduct: false }))
add('cards-grid-9', withReviews('KitReviewCards', { columns: 9 }))
add('cards-row', withReviews('KitReviewCards', { layout: 'row', showPhoto: true }))
add('cards-empty', one('KitReviewCards', { reviews: [] }))
add('wall', withReviews('KitReviewCards', { layout: 'wall', speed: 70, raised: true, showPhoto: true }, 6))
add('wall-one', withReviews('KitReviewCards', { layout: 'wall', speed: 500 }, 1))
add('wall-plain', withReviews('KitReviewCards', { layout: 'wall', showProduct: false }, 3))
add('reviewers', withReviews('KitReviewers', { total: 40, alignment: 'left' }, 6))
add('reviewers-center', withReviews('KitReviewers', { total: 2 }, 3))
add('reviewers-none', one('KitReviewers', { reviews: [], total: 0 }))
add('photos-browser', withReviews('KitReviewPhotos', { limit: 3, raised: true, seconds: 8 }, 6))
add('photos-browser-plain', withReviews('KitReviewPhotos', { address: 'waimers.in/reviews' }, 3))
add('photos-browser-long', withReviews('KitReviewPhotos', { seconds: 99 }, 2))
add('photos-browser-none', withReviews('KitReviewPhotos', {}, 0))
add('write', one('KitReviewWrite', {}))
add('write-raised', one('KitReviewWrite', { variant: 'raised', phoneFull: true, caps: true, title: '', note: '' }))
add('write-line', one('KitReviewWrite', { variant: 'line', label: 'Review <it>' }))
add('write-odd', one('KitReviewWrite', { variant: 'nope', placeholder: '' }))
add('write-blank', one('KitReviewWrite', { label: '  ' }))

writeFileSync(out, JSON.stringify(cases.map((c) => ({ ...c, html: draw(c.item, c.meta) })), null, 1))
console.log(`${cases.length} cases`)
