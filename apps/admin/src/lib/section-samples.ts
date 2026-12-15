/**
 * SOURCE OF TRUTH: the Add popover's live section previews — sample shop content.
 * WHAT: an imaginary shop's products, collections and posts, sample photos bundled in
 *       `public/section-samples/` (never hotlinked), and `withSampleContent`, which fills a
 *       section's empty pictures, words and product picks so a preview shows a real-looking
 *       section rather than an empty frame (Shopify's way). The words come from
 *       `data/section-samples.ts`, in the member's language.
 * WHY:  a section with its bare defaults draws a white box (a hero with no picture, a product row
 *       with no products); the preview must show what the section looks like in use.
 * Plain logic plus the blocks config the preview renders with; no React here.
 */
import {
  type ArticleLoader,
  type BlocksBrowseView,
  type BlocksCartView,
  type BlocksConfig,
  type CardCollection,
  type CardProduct,
  createBlocksConfig,
  type ProductDetail,
  type SectionMetadata,
} from '@commerce/blocks/puck'
import type { SectionSamplesCopy } from '@/data/section-samples'

type CardArticle = Awaited<ReturnType<ArticleLoader>>[number]

const PHOTOS = ['photo-1', 'photo-2', 'photo-3', 'photo-4'] as const
const PRODUCT_PHOTOS = ['product-1', 'product-2', 'product-3', 'product-4'] as const

/** A bundled sample picture's address on this admin (the preview frame has no base of its own). */
const sample = (origin: string, name: string) => `${origin}/section-samples/${name}.svg`

/**
 * Keys whose empty string is a picture, a logo or a face. Optional backdrops (a section's
 * background image) stay empty: filled, every section looked like a banner.
 */
const PICTURE_KEY = /^(?!.*(background|backdrop|bg)).*(image|photo|picture|poster|thumbnail)$/i
const LOGO_KEY = /logo/i
const AVATAR_KEY = /(avatar|portrait)/i
/** Keys whose empty string is words on the page, and which sample words fill them. */
const WORD_KEYS: [RegExp, keyof SectionSamplesCopy][] = [
  [/^(eyebrow|kicker|tagline|badge)$/i, 'eyebrow'],
  [/^(subheading|subtitle|subheadline)$/i, 'subheading'],
  [/^(heading|title|headline)$/i, 'heading'],
  [/^(body|text|description|content|copy|caption)$/i, 'body'],
  [/^(quote|testimonial|review)$/i, 'quote'],
  [/^(author|name|attribution)$/i, 'author'],
  [/^question$/i, 'question'],
  [/^answer$/i, 'answer'],
  [/^(label|buttonlabel|buttontext|ctalabel)$/i, 'button'],
]

export function sampleCatalog(words: SectionSamplesCopy, origin: string) {
  const products: CardProduct[] = words.products.map((title, i) => ({
    id: `sample-${i}`,
    handle: `sample-${i}`,
    title,
    vendor: words.vendor,
    productType: null,
    pricePaise: (1299 + i * 400) * 100,
    mrpPaise: i % 3 === 0 ? (1799 + i * 400) * 100 : null,
    available: 10,
    images: [
      { url: sample(origin, PRODUCT_PHOTOS[i % PRODUCT_PHOTOS.length] ?? 'product-1'), alt: title },
    ],
  }))
  const collections: CardCollection[] = words.collections.map((title, i) => ({
    handle: `sample-collection-${i}`,
    title,
    imageUrl: sample(origin, PHOTOS[i % PHOTOS.length] ?? 'photo-1'),
    productCount: 12 + i * 3,
  }))
  const articles: CardArticle[] = words.articles.map((title, i) => ({
    id: `sample-article-${i}`,
    href: '#',
    title,
    excerpt: words.excerpt,
    author: words.vendor,
    publishedAt: '2026-01-01T00:00:00.000Z',
    dateLabel: words.date,
    imageUrl: sample(origin, PHOTOS[(i + 1) % PHOTOS.length] ?? 'photo-1'),
    imageAlt: title,
    blogTitle: words.blog,
  }))
  return { products, collections, articles }
}

/** Which sample menu a Menu block's handle reads, by its words. */
const MENU_WORDS = [/shop/i, /help|support/i, /about|company/i, /legal|polic/i]

/** A small stable number for a handle, so each one shows the same links every time. */
const handleHash = (handle: string) =>
  [...handle].reduce((sum, ch) => (sum * 31 + ch.charCodeAt(0)) % 9973, 7)

/**
 * A sample store menu for a Menu block's handle (footer link columns), its links going nowhere:
 * Shop, Help, About or Legal by the handle's words, else four sample product names (a category
 * column), starting at a place the handle picks so neighbouring columns differ.
 */
export function sampleMenu(words: SectionSamplesCopy, handle: string) {
  const index = MENU_WORDS.findIndex((pattern) => pattern.test(handle))
  const named = words.menus[index]
  if (named)
    return { title: named.title, links: named.links.map((label) => ({ label, href: '#' })) }
  const start = handleHash(handle) % words.products.length
  const links = [0, 1, 2, 3].map((i) => ({
    label: words.products[(start + i) % words.products.length] ?? '',
    href: '#',
  }))
  return { title: words.collections[0] ?? '', links }
}

/** The blocks config a preview renders with: the sample catalogue instead of the store's. */
export function sampleBlocksConfig(words: SectionSamplesCopy, origin: string): BlocksConfig {
  const { products, collections, articles } = sampleCatalog(words, origin)
  return createBlocksConfig(async ({ limit }) => products.slice(0, limit), {
    // The Blocks theme's footer and header: sample menus and the sample brand's name.
    loadMenu: async (handle) => sampleMenu(words, handle),
    loadBrand: async () => ({ name: words.vendor, logoUrl: null }),
    loadArticles: async ({ limit }) => articles.slice(0, limit),
    loadCollections: async (handles) =>
      handles.length ? collections.slice(0, handles.length) : collections,
    loadProduct: async (handle) => products.find((p) => p.handle === handle) ?? products[0] ?? null,
  })
}

/**
 * What a preview's page hands its sections: a sample product, so a product page section (the
 * Blocks theme's Product information) draws a real-looking buy box instead of nothing.
 */
export function samplePreviewMetadata(words: SectionSamplesCopy, origin: string): SectionMetadata {
  const { products, collections } = sampleCatalog(words, origin)
  const [card] = products
  const colours = words.colours.map((value, i) => ({ id: `c${i}`, value }))
  const sizes = words.sizes.map((value, i) => ({ id: `s${i}`, value }))
  const product: ProductDetail = {
    id: 'sample-product',
    handle: card?.handle ?? 'sample-0',
    title: card?.title ?? words.heading,
    description: words.body,
    vendor: words.vendor,
    productType: null,
    images: PRODUCT_PHOTOS.map((name) => ({ url: sample(origin, name), alt: card?.title ?? null })),
    options: [
      { id: 'colour', name: words.colour, values: colours },
      { id: 'size', name: words.size, values: sizes },
    ],
    variants: colours.flatMap((c, i) =>
      sizes.map((s, j) => ({
        id: `v${i}-${j}`,
        title: `${c.value} / ${s.value}`,
        sku: null,
        pricePaise: card?.pricePaise ?? 129900,
        mrpPaise: card?.mrpPaise ?? 179900,
        available: 10,
        purchasable: true,
        optionValueIds: [c.id, s.id],
        imageUrl: null,
      })),
    ),
  }
  const browseView: BlocksBrowseView = {
    kind: 'collection',
    path: '/collections/sample',
    title: collections[0]?.title ?? words.heading,
    description: words.body,
    imageUrl: null,
    products: products.slice(0, 6),
    total: products.length,
    page: 1,
    pages: 2,
    sort: 'manual',
    sortParam: null,
    sorts: [{ value: 'manual', label: words.button }],
    groups: [
      {
        id: 'colour',
        title: words.colour,
        param: 'filter.v.option.colour',
        type: 'list',
        values: words.colours.map((value, i) => ({
          value,
          label: value,
          count: 4 - i,
          checked: i === 0,
        })),
        open: true,
      },
      {
        id: 'size',
        title: words.size,
        param: 'filter.v.option.size',
        type: 'list',
        values: words.sizes.map((value) => ({ value, label: value, count: 3, checked: false })),
        open: true,
      },
    ],
    active: [{ label: words.colours[0] ?? '', href: '#' }],
    clearHref: '#',
    pageHref: '#',
  }
  const lines = products.slice(0, 2).map((p, i) => ({
    id: `line-${i}`,
    variantId: `v${i}`,
    productHandle: p.handle,
    productTitle: p.title,
    variantTitle: words.colours[i] ?? '',
    imageUrl: p.images[0]?.url ?? null,
    quantity: i + 1,
    unitPricePaise: p.pricePaise ?? 0,
    linePaise: (p.pricePaise ?? 0) * (i + 1),
    available: 10,
    preorder: null,
    priceChanged: false,
  }))
  const subtotal = lines.reduce((n, l) => n + l.linePaise, 0)
  const cartView: BlocksCartView = {
    lines,
    itemCount: lines.reduce((n, l) => n + l.quantity, 0),
    subtotalPaise: subtotal,
    discount: null,
    totalPaise: subtotal,
    shippingLabel: words.button,
    freeShippingPaise: subtotal + 50000,
    taxNote: words.subheading,
    paymentLabels: ['UPI', 'Cards'],
    shopHref: '#',
    priceChangedNote: '',
  }
  return { product, browseView, cartView, appBlockContext: { rating: { rating: 4.7, count: 128 } } }
}

const isEmptyHtml = (value: string) => value.replace(/<[^>]*>|&nbsp;|\s/g, '') === ''

/**
 * A section's settings with every empty picture, word and product pick filled from the samples:
 * pictures (`{ url: '' }` or a bare empty string under a picture key) get a bundled photo, empty
 * headings and text get sample words, empty product or collection handles point at the sample
 * catalogue. Anything the section already has is kept. Pictures take turns through the photos.
 */
export function withSampleContent<T>(
  props: T,
  words: SectionSamplesCopy,
  origin: string,
  /** Blocks pieces start with finished words; an empty one (a signup's heading) stays empty. */
  picturesOnly = false,
): T {
  let photo = 0
  const nextPhoto = () => sample(origin, PHOTOS[photo++ % PHOTOS.length] ?? 'photo-1')
  const pictureFor = (key: string) =>
    LOGO_KEY.test(key)
      ? sample(origin, 'logo')
      : AVATAR_KEY.test(key)
        ? sample(origin, 'avatar')
        : nextPhoto()
  const fill = (value: unknown, key: string): unknown => {
    if (Array.isArray(value)) return value.map((v) => fill(v, key))
    if (value && typeof value === 'object') {
      const obj = value as Record<string, unknown>
      // A Blocks Logo with no picture shows the (sample) store's name, as a new store's does.
      if (obj.type === 'BlocksLogo') return obj
      // A picture setting: `{ url, alt }`.
      if (
        'url' in obj &&
        'alt' in obj &&
        obj.url === '' &&
        (PICTURE_KEY.test(key) || LOGO_KEY.test(key) || AVATAR_KEY.test(key) || key === '')
      )
        return { ...obj, url: pictureFor(key) }
      return Object.fromEntries(Object.entries(obj).map(([k, v]) => [k, fill(v, k)]))
    }
    if (typeof value !== 'string' || !isEmptyHtml(value)) return value
    if (/handle$/i.test(key)) return /collection/i.test(key) ? 'sample-collection-0' : 'sample-0'
    if (PICTURE_KEY.test(key) || LOGO_KEY.test(key) || AVATAR_KEY.test(key)) return pictureFor(key)
    if (picturesOnly) return value
    const match = WORD_KEYS.find(([pattern]) => pattern.test(key))
    if (!match) return value
    const text = words[match[1]]
    return typeof text === 'string' ? text : value
  }
  return fill(props, '') as T
}

type SlotChild = { type: string; props: Record<string, unknown> }
type FieldShape = { type?: string; allow?: readonly string[] }

/**
 * A kit section (or any group) whose slots start empty draws a blank box. In the preview every
 * empty slot that takes Blocks pieces gets a sample heading, text and button, through the blocks'
 * own defaults, so a Section, Tabs or Carousel shows what it looks like in use. Slots with
 * children keep them (their own empty slots are filled the same way); the merchant's new section
 * still starts with the kit's real defaults, this is the preview only.
 */
export function withSampleBlocks(
  type: string,
  props: Record<string, unknown>,
  config: BlocksConfig,
  words: SectionSamplesCopy,
): Record<string, unknown> {
  const components = config.components as Record<
    string,
    { fields?: Record<string, FieldShape>; defaultProps?: Record<string, unknown> } | undefined
  >
  const child = (t: string, own: Record<string, unknown>): SlotChild => ({
    type: t,
    props: { ...components[t]?.defaultProps, ...own },
  })
  const samples = (parent: string, allow: readonly string[] | undefined): SlotChild[] => {
    const takes = (t: string) => t in components && (!allow || allow.includes(t))
    // A row that moves shows several short items: collection names in a marquee, picture cards
    // in a carousel.
    if (parent === 'KitMarquee' && takes('BlocksHeading'))
      return words.collections.map((name) => child('BlocksHeading', { text: name, size: 'h3' }))
    if (parent === 'KitCarousel' && takes('BlocksGroup'))
      return words.collections.map((name) =>
        child('BlocksGroup', {
          gap: 8,
          content: [
            child('BlocksImage', { image: { url: '', alt: name }, ratio: 'portrait' }),
            child('BlocksHeading', { text: name, size: 'h3' }),
          ],
        }),
      )
    return [
      takes('BlocksHeading') ? child('BlocksHeading', { text: words.heading, size: 'h2' }) : null,
      takes('BlocksText') ? child('BlocksText', { body: `<p>${words.body}</p>` }) : null,
      takes('BlocksButton') ? child('BlocksButton', { label: words.button }) : null,
    ].filter((c): c is SlotChild => c !== null)
  }
  const fill = (t: string, own: Record<string, unknown>): Record<string, unknown> => {
    const fields = components[t]?.fields ?? {}
    const out = { ...own }
    for (const [key, field] of Object.entries(fields)) {
      if (field?.type !== 'slot') continue
      const value = own[key]
      const kids = Array.isArray(value) ? (value as SlotChild[]) : []
      out[key] = kids.length
        ? kids.map((k) => ({ ...k, props: fill(k.type, k.props ?? {}) }))
        : samples(t, field.allow)
    }
    return out
  }
  // Only the Blocks pack's pieces: a library section's slots keep their own starting blocks.
  return /^(Blocks|Kit)[A-Z]/.test(type) ? fill(type, props) : props
}
