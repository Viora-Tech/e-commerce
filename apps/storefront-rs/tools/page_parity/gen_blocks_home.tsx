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
type Meta = { inject?: Record<string, Record<string, unknown>>; later?: boolean }

/** Puts each block's resolved props in place, as `resolveAllData` does. */
function withResolved(item: Item, meta: Meta): Item {
  const props = { ...item.props }
  const extra = meta.inject?.[String(props.id ?? '')]
  if (extra) Object.assign(props, extra)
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
    if (b.type === 'KitProduct') inject[id] = { resolved: null }
    // The Reviews app's blocks are not ported (the page hands back): nothing published.
    if (b.type === 'KitReviewCards' || b.type === 'KitReviewPhotos') inject[id] = { reviews: [] }
    if (b.type === 'KitReviewers') inject[id] = { reviews: [], total: 0 }
    if (b.type === 'KitRating' && b.props.source !== 'fixed') inject[id] = { rating: 0, count: 0 }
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
home.forEach((s, i) => add(`home-${i}`, s, { inject: homeInject, later: true }))
const aboutInject = injectFor(about)
about.forEach((s, i) => add(`about-${i}`, s, { inject: aboutInject, later: true }))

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

writeFileSync(out, JSON.stringify(cases.map((c) => ({ ...c, html: draw(c.item, c.meta) })), null, 1))
console.log(`${cases.length} cases`)
