import type { TemplateSection } from '@commerce/core/theme'
import {
  type CustomizeDoc,
  FOOTER_ZONE,
  HEADER_ZONE,
  MAIN_ZONE,
  zoneSections,
} from './customize-doc'
import { plainText } from './customize-row-detail'

/**
 * SOURCE OF TRUTH: the short settings panels of the most used blocks (Figma "Editor sidebars ·
 * Shopify copy", frames 92 to 101). WHICH fields a panel draws itself (the rest wait under "More
 * settings"), and the pure edits behind its controls: a section's settings often live on a block
 * inside it (a slideshow's carousel, a testimonial's stars). Plain logic with no JSX.
 */

/** A block type with its own panel → the fields the panel shows, so nothing is drawn twice. */
const PANEL_FIELDS: Record<string, readonly string[]> = {
  BlocksButton: ['label', 'href', 'width', 'full', 'newTab'],
  BlocksHeading: ['text', 'level', 'alignment'],
  BlocksGroup: ['direction', 'align', 'gap', 'width', 'scheme'],
  KitColumns: ['columns', 'ratio', 'gap', 'phone'],
  KitTabs: ['openFirst'],
  BlocksSlideshow: [],
  BlocksSlide: ['image', 'video', 'mobileVideo'],
  BlocksTestimonials: [],
  BlocksRelatedProducts: ['hideEmpty'],
  BlocksEmailSignup: ['placeholder', 'button', 'buttonLook', 'success'],
  BlocksImageWithText: ['imageSide', 'split', 'pictureHeight', 'pictureFirst'],
}

/** The fields a type's panel draws itself; null for a type with no panel. */
export const panelFields = (type: string | undefined): readonly string[] | null =>
  type && Object.hasOwn(PANEL_FIELDS, type) ? (PANEL_FIELDS[type] ?? null) : null

const blocksOf = (content: unknown): TemplateSection[] =>
  Array.isArray(content) ? (content as TemplateSection[]) : []

/** The first block of one of `types` inside `content`, at any depth, hidden ones left out. */
export function findInside(content: unknown, types: readonly string[]): TemplateSection | null {
  for (const block of blocksOf(content)) {
    if (block.props._hidden === true) continue
    if (types.includes(block.type)) return block
    const inside = findInside(block.props.content, types)
    if (inside) return inside
  }
  return null
}

/** `content` with every block `fn` changes, at any depth. Returning the block itself keeps it. */
export function mapInside(
  content: unknown,
  fn: (block: TemplateSection) => TemplateSection,
): TemplateSection[] {
  return blocksOf(content).map((block) => {
    const next = fn(block)
    return Array.isArray(next.props.content)
      ? { ...next, props: { ...next.props, content: mapInside(next.props.content, fn) } }
      : next
  })
}

/** A block from a section's starting content, ready for the page: it and all inside get an id. */
export const withNewIds = (block: { type: string; props: Record<string, unknown> }) =>
  mapInside([block], (b) => ({
    ...b,
    props: { ...b.props, id: `${b.type}-${globalThis.crypto.randomUUID()}` },
  }))[0] as TemplateSection

/** A block with some settings changed; `undefined` takes a setting away. */
export function withProps(block: TemplateSection, values: Record<string, unknown>) {
  const props: TemplateSection['props'] = { ...block.props }
  for (const [key, value] of Object.entries(values)) {
    if (value === undefined) delete props[key]
    else props[key] = value
  }
  return { ...block, props }
}

/** The choices a control offers plus the saved one when it is another, so it is never hidden. */
export function withSaved<T extends { value: string }>(
  options: readonly T[],
  saved: string,
  label: (value: string) => string,
): { value: string; label: string }[] {
  const shown = options.map((o) => ({ ...o, label: label(o.value) }))
  return shown.some((o) => o.value === saved)
    ? shown
    : [...shown, { value: saved, label: label(saved) }]
}

/** The tag a heading draws: its own level, else its size's. */
export const headingLevel = (props: Record<string, unknown>): string =>
  typeof props.level === 'string' && props.level ? props.level : String(props.size ?? 'h3')

/** Blocks that are always the page's main heading. */
const PAGE_TITLES = new Set(['BlocksProductTitle', 'BlocksArticleTitle'])

function isMainHeading({ type, props }: TemplateSection): boolean {
  if (PAGE_TITLES.has(type)) return true
  if (type === 'BlocksHeading') return headingLevel(props) === 'h1'
  if (type === 'BlocksText') return props.preset === 'h1'
  if (type === 'BlocksCollectionBanner') return props.showTitle !== false
  return type === 'BlocksSlide' && props.look === 'film' && Boolean(props.hiddenTitle)
}

/** The section holding another H1 than the heading `id`, the first on the page; null for none. */
export function otherMainHeading(doc: CustomizeDoc, id: string): TemplateSection | null {
  const holds = (block: TemplateSection): boolean =>
    block.props._hidden !== true &&
    ((block.props.id !== id && isMainHeading(block)) || blocksOf(block.props.content).some(holds))
  for (const zone of [HEADER_ZONE, MAIN_ZONE, FOOTER_ZONE]) {
    const found = zoneSections(doc, zone).find(holds)
    if (found) return found
  }
  return null
}

/** One padding for all four sides, or null when they differ. */
export function evenPadding(value: unknown): number | null {
  const sides = ['top', 'bottom', 'left', 'right'].map((side) =>
    Number((value as Record<string, unknown> | null | undefined)?.[side] ?? 0),
  )
  return sides.every((n) => n === sides[0]) ? (sides[0] ?? 0) : null
}

/**
 * The Columns block's groups for a new count: empty ones added at the end, or empty ones at the
 * end taken away. A column holding something always stays.
 */
export function columnsFor(
  content: unknown,
  count: number,
  column: TemplateSection,
): TemplateSection[] {
  const now = [...blocksOf(content)]
  while (now.length > count && blocksOf(now.at(-1)?.props.content).length === 0) now.pop()
  while (now.length < count) now.push(withNewIds(column))
  return now
}

const CARDS = ['BlocksGrid', 'KitCarousel']

/** What holds a Testimonials section's quotes, hidden or not (From reviews hides it). */
export function quoteCards(content: unknown): TemplateSection | null {
  for (const block of blocksOf(content)) {
    if (CARDS.includes(block.type)) return block
    const inside = quoteCards(block.props.content)
    if (inside) return inside
  }
  return null
}

/** `"Best glasspad I have…" · Arjun`: a quote's first words and who said it; '' for neither. */
export function quoteTitle(card: TemplateSection, max = 18): string {
  const texts: string[] = []
  mapInside([card], (block) => {
    const words = typeof block.props.body === 'string' ? plainText(block.props.body) : ''
    if (block.type === 'BlocksText' && words) texts.push(words)
    return block
  })
  const bare = (texts[0] ?? '').replace(/^["“”']+|["“”']+$/g, '')
  const quote = bare.length > max ? `${bare.slice(0, max).trimEnd()}…` : bare
  const author = texts.length > 1 ? texts.at(-1) : ''
  return [quote && `“${quote}”`, author].filter(Boolean).join(' · ')
}

/** Quotes as a grid or a carousel: the same block, its cards and its column count kept. */
export function quoteLayout(content: unknown, id: string, layout: 'grid' | 'carousel') {
  return mapInside(content, (block) => {
    if (block.props.id !== id) return block
    const { content: cards, gap, _hidden } = block.props
    const shared = { id, content: cards, gap, ...(_hidden === undefined ? {} : { _hidden }) }
    const count = quoteColumns(block)
    if (layout === 'grid' && block.type !== 'BlocksGrid')
      return { type: 'BlocksGrid', props: { ...shared, columns: count, phoneColumns: '1' } }
    if (layout === 'carousel' && block.type !== 'KitCarousel')
      return {
        type: 'KitCarousel',
        props: {
          ...shared,
          perView: count,
          perViewPhone: 1,
          autoplay: false,
          interval: 6,
          arrows: true,
          dots: false,
          controls: 'below',
          screen: false,
          scrollCue: '',
        },
      }
    return block
  })
}

/** How many quotes sit side by side on a computer. */
export const quoteColumns = (cards: TemplateSection): number =>
  Number((cards.type === 'KitCarousel' ? cards.props.perView : cards.props.columns) ?? 3)

/** Whether any quote shows its stars; null when no quote has a rating. */
export function quoteStars(content: unknown): boolean | null {
  let found: boolean | null = null
  mapInside(content, (block) => {
    if (block.type === 'KitRating') found = found === true || block.props._hidden !== true
    return block
  })
  return found
}

export const withQuoteStars = (content: unknown, on: boolean) =>
  mapInside(content, (block) =>
    block.type === 'KitRating' ? withProps(block, { _hidden: on ? undefined : true }) : block,
  )

/** The review cards standing in for the quotes, when "From reviews" is on. */
export const reviewCards = (content: unknown) => findInside(content, ['KitReviewCards'])

/**
 * "From reviews": the store's best reviews in the quotes' place, the typed quotes hidden and
 * kept, so turning it off brings them back.
 */
export function withReviews(
  content: unknown,
  on: boolean,
  cards: TemplateSection,
  fresh: TemplateSection,
): TemplateSection[] {
  let has = false
  const next = mapInside(content, (block) => {
    if (block.type === 'KitReviewCards') {
      has = true
      return withProps(block, { _hidden: on ? undefined : true })
    }
    return block.props.id === cards.props.id
      ? withProps(block, { _hidden: on ? true : undefined })
      : block
  })
  if (!on || has) return next
  const insert = (blocks: TemplateSection[]): TemplateSection[] =>
    blocks.flatMap((block) =>
      block.props.id === cards.props.id
        ? [block, fresh]
        : Array.isArray(block.props.content)
          ? [withProps(block, { content: insert(blocksOf(block.props.content)) })]
          : [block],
    )
  return insert(next)
}

/** A carousel's controls as one choice. */
export const carouselControls = (props: Record<string, unknown>) =>
  props.arrows === true
    ? props.dots === true
      ? 'both'
      : 'arrows'
    : props.dots === true
      ? 'dots'
      : 'none'

/** A picked list as saved (handles with commas between) ↔ its handles. */
export const parseHandles = (value: unknown): string[] =>
  (typeof value === 'string' ? value.split(',') : []).map((h) => h.trim()).filter(Boolean)
