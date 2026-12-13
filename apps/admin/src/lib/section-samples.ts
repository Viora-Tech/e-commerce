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
  type BlocksConfig,
  type CardCollection,
  type CardProduct,
  createBlocksConfig,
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

/** The blocks config a preview renders with: the sample catalogue instead of the store's. */
export function sampleBlocksConfig(words: SectionSamplesCopy, origin: string): BlocksConfig {
  const { products, collections, articles } = sampleCatalog(words, origin)
  return createBlocksConfig(async ({ limit }) => products.slice(0, limit), {
    loadArticles: async ({ limit }) => articles.slice(0, limit),
    loadCollections: async (handles) =>
      handles.length ? collections.slice(0, handles.length) : collections,
    loadProduct: async (handle) => products.find((p) => p.handle === handle) ?? products[0] ?? null,
  })
}

const isEmptyHtml = (value: string) => value.replace(/<[^>]*>|&nbsp;|\s/g, '') === ''

/**
 * A section's settings with every empty picture, word and product pick filled from the samples:
 * pictures (`{ url: '' }` or a bare empty string under a picture key) get a bundled photo, empty
 * headings and text get sample words, empty product or collection handles point at the sample
 * catalogue. Anything the section already has is kept. Pictures take turns through the photos.
 */
export function withSampleContent<T>(props: T, words: SectionSamplesCopy, origin: string): T {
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
    const match = WORD_KEYS.find(([pattern]) => pattern.test(key))
    if (!match) return value
    const text = words[match[1]]
    return typeof text === 'string' ? text : value
  }
  return fill(props, '') as T
}
