import type { TemplateSection } from '@commerce/core/theme'

/**
 * The content part of a nested block's Layers name, Shopify style: "Text – Pro-grade gear…",
 * "Heading – Get drops first", "Button – Shop all", "Image – <alt or file name>",
 * "Menu – <menu title>". Read from the block's own props by their usual names, so the Blocks
 * theme and any other slot block are named the same way. Rich text loses its HTML.
 * Plain logic with no JSX.
 */

/** Text props, in the order a block's words are looked for. */
const TEXT_KEYS = ['text', 'heading', 'title', 'label', 'body', 'content', 'html', 'caption']

/** Picture props: an `{ url, alt }` object or a plain URL. */
const IMAGE_KEYS = ['image', 'src', 'img']

/** Longer than a row ever shows; the row's own ellipsis trims the rest. */
const MAX_CHARS = 120

const ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  '#39': "'",
}

/** Rich text (or plain) as one line of words: tags out, a few entities decoded, spaces collapsed. */
export function plainText(value: string): string {
  return value
    .replace(/<[^>]*>/g, ' ')
    .replace(/&(#39|[a-z]+);/gi, (m, name: string) => ENTITIES[name.toLowerCase()] ?? m)
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_CHARS)
}

/** A file an upload named by its id (`01a1fd68-3be1-75eb-….webp`): no name a person gave it. */
const ID_FILE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i

/** `https://cdn/…/hero-mouse.webp?v=2` → `hero-mouse.webp`; '' when the name is only an id. */
function fileName(url: string): string {
  const path = url.split(/[?#]/)[0] ?? ''
  const last = path.split('/').filter(Boolean).at(-1) ?? ''
  if (ID_FILE.test(last)) return ''
  try {
    return decodeURIComponent(last)
  } catch {
    return last
  }
}

function imageDetail(value: unknown): string {
  if (typeof value === 'string') return /^(https?:|\/)/.test(value) ? fileName(value) : ''
  if (!value || typeof value !== 'object') return ''
  const { alt, url } = value as { alt?: unknown; url?: unknown }
  if (typeof alt === 'string' && alt.trim()) return plainText(alt)
  return typeof url === 'string' && url.trim() ? fileName(url.trim()) : ''
}

/** The words one block shows, pictures aside ('' for none). */
function blockWords(props: Record<string, unknown>): string {
  for (const key of TEXT_KEYS) {
    const value = props[key]
    const words = typeof value === 'string' ? plainText(value) : ''
    if (words) return words
  }
  return ''
}

/** A store menu or collection, as far as naming a block needs it. */
type MenuTitle = { handle: string; title: string }

/** Blocks with no words of their own, named by the product or collection they show. */
const SHOWS_PRODUCT = new Set(['KitOrbitItem', 'KitProduct', 'KitBrandTile'])

/**
 * What the block shows, as one line ('' when it shows nothing worth naming: a group, a divider,
 * an empty text). `menus` names a Menu block by its store menu's title, `collections` a block that
 * shows a product out of a collection.
 */
export function blockDetail(
  block: TemplateSection,
  menus: readonly MenuTitle[] | null | undefined,
  collections?: readonly MenuTitle[] | null | undefined,
): string {
  const props = (block.props ?? {}) as Record<string, unknown>
  if (typeof props.menu === 'string' && props.menu.trim()) {
    const menu = menus?.find((m) => m.handle === (props.menu as string).trim())
    const heading = typeof props.heading === 'string' ? props.heading.trim() : ''
    return plainText(menu?.title || heading)
  }
  const own = blockWords(props)
  if (own) return own
  if (SHOWS_PRODUCT.has(block.type)) {
    const handle = typeof props.collection === 'string' ? props.collection.trim() : ''
    const title = collections?.find((c) => c.handle === handle)?.title
    return productName(props) || (title ? plainText(title) : '')
  }
  for (const key of IMAGE_KEYS) {
    const words = imageDetail(props[key])
    if (words) return words
  }
  return ''
}

/** A product block's product: its title once loaded, else its handle as words. */
function productName(props: Record<string, unknown>): string {
  const handle = typeof props.productHandle === 'string' ? props.productHandle.trim() : ''
  if (!handle) return ''
  const found = props.resolved as
    | { title?: unknown; product?: { title?: unknown } }
    | null
    | undefined
  const title = found?.title ?? found?.product?.title
  if (typeof title === 'string' && title.trim()) return plainText(title)
  const words = handle.replace(/-+/g, ' ').trim()
  return words.charAt(0).toUpperCase() + words.slice(1)
}

/** The first words or product inside a block, at any depth, in reading order ('' for none). */
function wordsInside(content: unknown): string {
  if (!Array.isArray(content)) return ''
  for (const child of content as TemplateSection[]) {
    const props = (child?.props ?? {}) as Record<string, unknown>
    if (props._hidden === true) continue
    const words = blockWords(props) || productName(props) || wordsInside(props.content)
    if (words) return words
  }
  return ''
}

/**
 * A slide in Layers: what it shows, from its own words down to the product or heading inside it
 * ("Slide – Pulsar TenZ 2.0"), else its number ("Slide 1"), so a row never reads as a picture's
 * upload id. Any other block, or a slide the merchant renamed, keeps `name`.
 */
export function slideRow(
  name: string,
  block: TemplateSection,
  index: number,
  detail: string | null,
): { name: string; detail: string | null } {
  if (block.type !== 'BlocksSlide' || detail) return { name, detail }
  const inside = wordsInside(block.props.content)
  if (inside) return { name, detail: inside }
  const renamed = typeof block.props._name === 'string' && block.props._name.trim() !== ''
  return { name: renamed ? name : `${name} ${index + 1}`, detail: null }
}

/** Rows of one kind side by side, where the kind says nothing: each goes by its own words. */
const NAMED_BY_WORDS = new Set(['KitAccordionItem', 'BlocksMenu'])

/**
 * An accordion row as its question ("How long does delivery take?") and a Menu block as its menu
 * ("Footer · Shop"), unless it was renamed. A new theme's menus are named like their heading,
 * which is no rename.
 */
export function wordsAsName(
  row: { name: string; detail: string | null },
  block: TemplateSection,
): { name: string; detail: string | null } {
  const own = typeof block.props._name === 'string' ? block.props._name.trim() : ''
  const renamed = own !== '' && own !== block.props.heading
  return row.detail && !renamed && NAMED_BY_WORDS.has(block.type)
    ? { name: row.detail, detail: null }
    : row
}

/** The detail shown after the name, or null when there is none or it only repeats the name. */
export function rowDetail(
  name: string,
  block: TemplateSection,
  menus: readonly MenuTitle[] | null | undefined,
  collections?: readonly MenuTitle[] | null | undefined,
): string | null {
  const detail = blockDetail(block, menus, collections)
  if (!detail || detail.toLowerCase() === name.trim().toLowerCase()) return null
  return detail
}

/** The store's collections with Shopify's built-in `all` named, unless the store has its own. */
export function withAllProducts(
  collections: readonly MenuTitle[] | null | undefined,
  title: string,
): readonly MenuTitle[] {
  const own = collections ?? []
  return own.some((c) => c.handle === 'all') ? own : [...own, { handle: 'all', title }]
}
