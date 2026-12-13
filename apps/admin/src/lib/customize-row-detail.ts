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

/** `https://cdn/…/hero-mouse.webp?v=2` → `hero-mouse.webp`. */
function fileName(url: string): string {
  const path = url.split(/[?#]/)[0] ?? ''
  const last = path.split('/').filter(Boolean).at(-1) ?? ''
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

/** A store menu, as far as naming a Menu block needs it. */
type MenuTitle = { handle: string; title: string }

/**
 * What the block shows, as one line ('' when it shows nothing worth naming: a group, a divider,
 * an empty text). `menus` names a Menu block by its store menu's title.
 */
export function blockDetail(
  block: TemplateSection,
  menus: readonly MenuTitle[] | null | undefined,
): string {
  const props = (block.props ?? {}) as Record<string, unknown>
  if (typeof props.menu === 'string' && props.menu.trim()) {
    const menu = menus?.find((m) => m.handle === (props.menu as string).trim())
    const heading = typeof props.heading === 'string' ? props.heading.trim() : ''
    return plainText(menu?.title || heading)
  }
  for (const key of TEXT_KEYS) {
    const value = props[key]
    if (typeof value !== 'string') continue
    const words = plainText(value)
    if (words) return words
  }
  for (const key of IMAGE_KEYS) {
    const words = imageDetail(props[key])
    if (words) return words
  }
  return ''
}

/** The detail shown after the name, or null when there is none or it only repeats the name. */
export function rowDetail(
  name: string,
  block: TemplateSection,
  menus: readonly MenuTitle[] | null | undefined,
): string | null {
  const detail = blockDetail(block, menus)
  if (!detail || detail.toLowerCase() === name.trim().toLowerCase()) return null
  return detail
}
