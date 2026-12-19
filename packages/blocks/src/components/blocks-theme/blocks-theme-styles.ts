/**
 * The Blocks theme's shared class strings and the group layout (`groupLayout`): every group and
 * block reads only the theme tokens (`--background`, `--foreground`, `--primary`, `--border`,
 * `--radius`, `--font-heading`, `--font-body`, from `blocksTokenVars` in core), so a few Theme
 * settings restyle all of them. Kept whole here so Tailwind finds them (`*-styles.ts` is scanned).
 * Pure.
 */
import type { CSSProperties } from 'react'
import { type FlowProps, flowExtras } from './blocks-flow-styles'

export type GroupLayoutProps = FlowProps & {
  direction?: 'row' | 'column' | undefined
  gap?: number | undefined
  align?: 'start' | 'center' | 'end' | 'stretch' | undefined
  justify?: 'start' | 'center' | 'end' | 'between' | undefined
  wrap?: boolean | undefined
  /** Per side; a plain number (older groups) pads every side. */
  padding?: Sides | number | undefined
  stackOnPhone?: boolean | undefined
  /** Older groups: "Fill the space left". `width: 'fill'` now. */
  grow?: boolean | undefined
  width?: 'fit' | 'fill' | undefined
  mobileWidth?: 'fit' | 'fill' | undefined
  height?: 'fit' | 'fill' | undefined
  maxWidth?: number | undefined
  borderStyle?: 'none' | 'solid' | undefined
  borderWidth?: number | undefined
  /** Older saved groups kept their colours at the top level; `colours` wins. */
  borderColor?: string | undefined
  background?: string | undefined
  radius?: string | number | undefined
  colours?: BlockColours | undefined
  /** Painted some other way (a colour scheme), so its corners are rounded all the same. */
  filled?: boolean | undefined
  /** The corners an empty `radius` means; the theme's own unless the group is a card or panel. */
  themeRadius?: string | undefined
}

const rem = (px: number | undefined, max: number): string | undefined =>
  typeof px === 'number' && Number.isFinite(px) && px > 0
    ? `${Number((Math.min(px, max) / 16).toFixed(4))}rem`
    : undefined

/** Padding per side, in px. */
export type Sides = {
  top?: number | undefined
  bottom?: number | undefined
  left?: number | undefined
  right?: number | undefined
}

/** Padding per side in rem; a plain number pads every side; zero or bad values are left out. */
export function paddingStyle(padding: Sides | number | undefined): CSSProperties {
  const sides: Sides =
    typeof padding === 'number'
      ? { top: padding, bottom: padding, left: padding, right: padding }
      : (padding ?? {})
  const style: CSSProperties = {}
  const top = rem(sides.top, 200)
  const bottom = rem(sides.bottom, 200)
  const left = rem(sides.left, 200)
  const right = rem(sides.right, 200)
  if (top) style.paddingTop = top
  if (bottom) style.paddingBottom = bottom
  if (left) style.paddingLeft = left
  if (right) style.paddingRight = right
  return style
}

/** The colour overrides a block can carry (its "Colours" settings); empty keeps the theme's. */
export type BlockColours = { [K in ColourKey]?: string | undefined }
export type ColourKey =
  | 'background'
  | 'text'
  | 'border'
  | 'button'
  | 'buttonText'
  | 'input'
  | 'line'
  | 'pill'

/**
 * Which colours each block offers, in the order the settings panel lists them. The same keys in
 * the same order for every block that has them (`BLOCK_COLOUR_KEYS` in core matches; a test
 * keeps them equal).
 */
export const BLOCK_COLOUR_KEYS: Record<string, readonly ColourKey[]> = {
  BlocksFooter: ['background', 'text'],
  BlocksGroup: ['background', 'text', 'border'],
  BlocksHeading: ['text', 'background'],
  BlocksText: ['text', 'background'],
  BlocksButton: ['button', 'buttonText'],
  BlocksMenu: ['text'],
  BlocksLogo: ['text'],
  BlocksSocialIcons: ['text'],
  BlocksEmailSignup: ['button', 'buttonText', 'input'],
  BlocksCopyright: ['text'],
  BlocksPaymentIcons: ['text', 'pill'],
  BlocksDivider: ['line'],
  BlocksAnnouncementBar: ['background', 'text'],
  BlocksHeader: ['background', 'text', 'border'],
  BlocksSearchIcon: ['text'],
  BlocksAccountIcon: ['text'],
  BlocksCartIcon: ['text', 'button', 'buttonText'],
  BlocksMobileMenu: ['text'],
  BlocksHero: ['background', 'text'],
  BlocksBadge: ['button', 'buttonText'],
  BlocksProductCard: ['background', 'text'],
  BlocksProductGrid: ['text'],
  BlocksFeaturedProducts: ['background', 'text'],
  BlocksGrid: ['text'],
  BlocksCollectionCard: ['text'],
  BlocksCollectionList: ['background', 'text'],
  BlocksImage: ['background'],
  BlocksIcon: ['text'],
  BlocksImageWithText: ['background', 'text'],
  BlocksFeatures: ['background', 'text'],
  BlocksNewsletter: ['background', 'text'],
  BlocksCardImage: ['background'],
  BlocksCardTitle: ['text'],
  BlocksCardPrice: ['text'],
  BlocksCardRating: ['text'],
  BlocksCardBadge: ['button', 'buttonText'],
  BlocksCardSwatches: ['border'],
  BlocksCardQuickAdd: ['button', 'buttonText'],
  BlocksCardWishlist: ['button'],
  BlocksProductGallery: ['background'],
  BlocksProductTitle: ['text'],
  BlocksProductPrice: ['text'],
  BlocksProductRating: ['text'],
  BlocksVariantPicker: ['text', 'border'],
  BlocksStockNote: ['text'],
  BlocksBuyButtons: ['button', 'buttonText', 'input'],
  BlocksDeliveryEstimate: ['text', 'button', 'buttonText', 'input'],
  BlocksProductDescription: ['text'],
  BlocksProductShare: ['text', 'border'],
  BlocksMainProduct: ['background', 'text'],
  BlocksCollectionBanner: ['text', 'background'],
  BlocksProductCount: ['text'],
  BlocksSortSelect: ['text', 'input'],
  BlocksFacetFilters: ['text', 'border', 'button', 'buttonText'],
  BlocksActiveFilters: ['text', 'border'],
  BlocksResultsGrid: ['text'],
  BlocksPagination: ['text'],
  BlocksEmptyState: ['background', 'text', 'border'],
  BlocksMainCollection: ['background', 'text'],
  BlocksCartTitle: ['text'],
  BlocksCartLines: ['text', 'border', 'input'],
  BlocksCartNote: ['text', 'input'],
  BlocksFreeShipping: ['text', 'button'],
  BlocksCartSummary: ['text', 'border'],
  BlocksCheckoutButton: ['button', 'buttonText'],
  BlocksCartContents: ['background', 'text'],
  BlocksMainCart: ['background', 'text'],
  BlocksSearchBox: ['input', 'button', 'buttonText'],
  BlocksPredictiveSearch: ['text', 'input', 'background'],
  BlocksMainSearch: ['background', 'text'],
  BlocksSlide: ['background', 'text'],
  BlocksSlideshow: ['background', 'text'],
  BlocksLogoList: ['background', 'text'],
  BlocksTestimonials: ['background', 'text'],
  BlocksFaq: ['background', 'text'],
  BlocksRichText: ['background', 'text'],
  BlocksVideo: ['background', 'text'],
  BlocksMultirow: ['background', 'text'],
  BlocksRelatedProducts: ['background', 'text'],
  BlocksRecentlyViewed: ['background', 'text'],
  BlocksSaleBanner: ['background', 'text'],
  BlocksContactForm: ['background', 'text'],
}

/**
 * A block's colour overrides as the theme tokens they replace, set on the block's own root so
 * everything inside repaints: text sets `--foreground` (and the muted text), the button its
 * `--primary` pair, the input `--input`, a line, pill or border `--border`. Bad or empty values
 * are left out, so the theme's colours show. `--button` is the same colour again, for the solid
 * button of a scheme that has one of its own.
 */
export function colourVars(colours: BlockColours | undefined): CSSProperties {
  const c = (key: ColourKey) => hexColour(colours?.[key])
  const vars: Record<string, string> = {}
  const text = c('text')
  if (text) {
    vars['--foreground'] = text
    vars['--muted-foreground'] = `color-mix(in oklab, ${text} 72%, transparent)`
    vars.color = text
  }
  const background = c('background')
  if (background) vars['--background'] = background
  const border = c('border') ?? c('line') ?? c('pill')
  if (border) vars['--border'] = border
  const button = c('button')
  if (button) {
    vars['--primary'] = button
    vars['--button'] = button
  }
  const buttonText = c('buttonText')
  if (buttonText) {
    vars['--primary-foreground'] = buttonText
    vars['--button-foreground'] = buttonText
  }
  const input = c('input')
  if (input) vars['--input'] = input
  return vars as CSSProperties
}

/**
 * The page-width content box (a section group's "Page" width), Figma 704:109532: 1280 px of content between 80 px sides on a
 * 1440 px page, centred on wider ones. `margin-inline` is inline because the base reset
 * (`* { margin: 0 }`, outside Tailwind's layers) beats `mx-auto`, which left the box stuck to the
 * left with an empty strip on the right.
 */
export const FOOTER_INNER = {
  className: 'w-full max-w-[90rem] px-5 md:px-10 lg:px-20',
  style: { marginInline: 'auto' },
} as const

/**
 * The wide content box (a section group's "Wide" width): at most 1440 px, sides growing with the
 * window from 20 to 40 px, unless the theme's tokens give it other sizes (`wideVars` in core).
 */
export const WIDE_INNER = {
  className: 'w-full max-w-(--bk-wide,90rem) px-(--bk-wide-sides,clamp(1.25rem,2.5vw,2.5rem))',
  style: { marginInline: 'auto' },
} as const

/** Text and type every block shares. */
export const BK = {
  body: 'font-(family-name:--font-body) text-(--foreground)',
  muted: 'text-(--muted-foreground)',
  heading: 'm-0 font-(family-name:--font-heading) font-semibold text-(--foreground)',
  link: 'text-(--muted-foreground) no-underline transition-colors hover:text-(--foreground)',
  focus:
    'outline-none focus-visible:ring-2 focus-visible:ring-(--ring) focus-visible:ring-offset-2 focus-visible:ring-offset-(--background)',
}

const DIRECTION = {
  column: 'flex-col',
  row: 'flex-row',
  /** A row on tablet and up, a column on a phone. */
  stacked: 'flex-col md:flex-row',
}
const REVERSE = { column: '', row: 'flex-row-reverse', stacked: 'md:flex-row-reverse' }
const ALIGN = {
  start: 'items-start',
  center: 'items-center',
  end: 'items-end',
  stretch: 'items-stretch',
}
const JUSTIFY = {
  start: 'justify-start',
  center: 'justify-center',
  end: 'justify-end',
  between: 'justify-between',
}

/** A colour a merchant typed: `#RGB`, `#RRGGBB` or `#RRGGBBAA`, else nothing. */
export const hexColour = (value: unknown): string | undefined =>
  typeof value === 'string' &&
  /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.test(value.trim())
    ? value.trim()
    : undefined

/** A radius override in px; empty (or not a number) keeps the theme's. */
function radiusOf(value: unknown, fallback = 'var(--radius)'): string {
  const n = typeof value === 'number' ? value : Number.parseFloat(String(value ?? ''))
  return Number.isFinite(n) && String(value ?? '').trim() !== ''
    ? `${Number((Math.max(0, Math.min(n, 64)) / 16).toFixed(4))}rem`
    : fallback
}

type Box = { className: string; style: CSSProperties }

/** A row stacks into a column on a phone unless "Stack on phone" is off. */
const directionOf = (p: Pick<GroupLayoutProps, 'direction' | 'stackOnPhone' | 'scrollOnPhone'>) =>
  p.direction === 'row'
    ? p.stackOnPhone === false || p.scrollOnPhone
      ? 'row'
      : 'stacked'
    : 'column'

/**
 * A group's two boxes: `box`, its place in the parent (fills the space left on tablet and up,
 * never past its max width) and its optional frame (border, background, radius overrides,
 * padding); `inner`, the flex row or column its blocks sit in. A row stacks into a column on a
 * phone unless "Stack on phone" is off.
 */
export function groupLayout(p: GroupLayoutProps): { box: Box; inner: Box } {
  const direction = directionOf(p)
  const borderColour = hexColour(p.colours?.border) ?? hexColour(p.borderColor)
  const background = hexColour(p.colours?.background) ?? hexColour(p.background)
  // "Solid" draws the line (the theme's border colour unless one is set); older groups drew it
  // whenever a border colour was set.
  const solid = p.borderStyle === 'solid' || (p.borderStyle === undefined && Boolean(borderColour))
  const lineWidth = rem(p.borderWidth, 16) ?? 'var(--border-width, 1px)'
  // A footer saved before Width existed kept "Fill the space left" as `grow`.
  const fill = p.width === 'fill' || p.grow === true
  const inner = [
    'flex min-w-0',
    DIRECTION[direction],
    p.wrap ? 'flex-wrap' : 'flex-nowrap',
    ALIGN[p.align ?? 'stretch'] ?? ALIGN.stretch,
    JUSTIFY[p.justify ?? 'start'] ?? JUSTIFY.start,
    p.height === 'fill' ? 'h-full' : '',
  ]
  const gap = rem(p.gap, 200)
  const flow = flowExtras(p, direction, gap)
  const box = [
    'min-w-0',
    fill ? 'md:flex-1' : '',
    p.mobileWidth === 'fill' ? 'max-md:w-full max-md:self-stretch' : '',
    p.height === 'fill' ? 'self-stretch' : '',
  ]
  return {
    box: {
      className: box.filter(Boolean).join(' '),
      style: {
        ...colourVars({ ...p.colours, border: borderColour, background }),
        ...paddingStyle(p.padding),
        maxWidth: rem(p.maxWidth, 2400),
        ...(solid ? { border: `${lineWidth} solid ${borderColour ?? 'var(--border)'}` } : {}),
        ...(background ? { backgroundColor: background } : {}),
        ...(solid || background || p.filled || p.themeRadius
          ? { borderRadius: radiusOf(p.radius, p.themeRadius) }
          : {}),
      },
    },
    inner: {
      className: [...inner, flow.className].filter(Boolean).join(' '),
      style: { gap, ...flow.style },
    },
  }
}

/** A leaf block's Layout and Padding settings (Shopify Horizon's block panel). */
export type LeafBoxProps = {
  width?: 'fit' | 'fill' | undefined
  alignment?: 'left' | 'center' | 'right' | undefined
  maxWidth?: 'narrow' | 'normal' | 'none' | undefined
  padding?: Sides | number | undefined
  colours?: BlockColours | undefined
}

const SELF = { left: 'flex-start', center: 'center', right: 'flex-end' } as const
const MAX_WIDTH = { narrow: '30rem', normal: '45rem' } as const

/**
 * The box a leaf block sits in. `real` when a Layout, Padding or background setting needs a box
 * of its own; otherwise colour overrides go on a box with no layout (`display: contents`), and a
 * block with none of them gets no box at all, so it draws exactly as before.
 */
export function leafBox(p: LeafBoxProps): { real: boolean; style: CSSProperties } {
  const vars = colourVars(p.colours)
  const background = hexColour(p.colours?.background)
  const padding = paddingStyle(p.padding)
  const align = p.alignment && p.alignment !== 'left' ? p.alignment : null
  const max = p.maxWidth === 'narrow' || p.maxWidth === 'normal' ? MAX_WIDTH[p.maxWidth] : null
  const real =
    p.width === 'fill' ||
    align !== null ||
    max !== null ||
    background !== undefined ||
    Object.keys(padding).length > 0
  if (!real)
    return { real, style: Object.keys(vars).length ? { display: 'contents', ...vars } : {} }
  return {
    real,
    style: {
      ...vars,
      ...padding,
      display: 'flex',
      flexDirection: 'column',
      minWidth: 0,
      ...(p.width === 'fill' ? { alignSelf: 'stretch', width: '100%' } : {}),
      ...(align ? { alignItems: SELF[align], textAlign: align } : {}),
      ...(align && p.width !== 'fill' ? { alignSelf: SELF[align] } : {}),
      ...(max ? { maxWidth: max } : {}),
      ...(background ? { backgroundColor: background } : {}),
    },
  }
}

/**
 * shadcn's Button variants, on the theme tokens. Fill, text and border are `!important`: the
 * storefront's base reset (`button { background: none; border: none }`, `a { color: inherit }`
 * in `styles/base.css`) is outside Tailwind's layers, so it beat the plain utilities and the
 * default button showed as bare text whatever the accent was.
 */
export const BUTTON = {
  base: 'inline-flex h-10 shrink-0 items-center justify-center gap-2 rounded-(--radius)! px-4 text-sm font-medium whitespace-nowrap no-underline transition-[background-color,border-color,color,opacity] disabled:pointer-events-none disabled:opacity-50',
  default:
    'border-0! bg-(--button,var(--primary))! text-(--button-foreground,var(--primary-foreground))! hover:opacity-90',
  /** Solid with a light top edge and a glow of its own colour; 3rem tall. */
  raised:
    'h-12! border-0! bg-(--button,var(--primary))! bg-[image:linear-gradient(to_bottom,rgb(255_255_255/0.1),transparent)]! px-[1.5625rem]! text-sm! font-semibold! text-(--button-foreground,var(--primary-foreground))! shadow-[inset_0_0.0625rem_0_rgb(255_255_255/0.18),0_0.0625rem_0.125rem_rgb(0_0_0/0.3),0_0.5rem_1.5rem_-0.5rem_color-mix(in_oklab,var(--button,var(--primary))_60%,transparent)] transition-[background-color,translate,scale]! hover:bg-[color-mix(in_oklab,var(--button,var(--primary))_88%,white)]! hover:bg-none! active:scale-[0.97] motion-safe:hover:-translate-y-px',
  /** Its quiet partner: a faint fill of the text colour inside a hairline. */
  quiet:
    'h-12! border-[length:max(1px,var(--border-width))]! border-solid! border-[color-mix(in_srgb,var(--foreground)_15%,transparent)]! bg-[color-mix(in_srgb,var(--foreground)_5%,transparent)]! px-6! text-sm! font-semibold! text-(--foreground)! transition-[background-color,translate,scale]! hover:bg-[color-mix(in_srgb,var(--foreground)_10%,transparent)]! active:scale-[0.97] motion-safe:hover:-translate-y-px',
  /** As tall, with nothing but an outline of the text colour: for a dark band. */
  clear:
    'h-12! border-[length:max(1px,var(--border-width))]! border-solid! border-(--foreground)! bg-transparent! px-6! text-sm! font-semibold! text-(--foreground)! transition-[background-color,translate,scale]! hover:bg-[color-mix(in_srgb,var(--foreground)_10%,transparent)]! active:scale-[0.97] motion-safe:hover:-translate-y-px',
  /** A wide quiet bar, its words at the left and an arrow on an accent key at the right. */
  bar: 'group/bar relative h-14! w-full max-w-96 justify-start! overflow-hidden border-[length:max(1px,var(--border-width))]! border-solid! border-[color-mix(in_srgb,var(--foreground)_15%,transparent)]! bg-(--muted)! pr-15! pl-5! text-[0.9375rem]! font-semibold! text-(--foreground)! shadow-[0_0.0625rem_0.125rem_rgb(10_10_10/0.04),0_0.75rem_2rem_-0.75rem_rgb(10_10_10/0.12)] hover:border-[color-mix(in_srgb,var(--primary)_60%,transparent)]! hover:text-(--primary)! active:scale-[0.97] motion-safe:hover:-translate-y-px transition-[border-color,color,translate,scale]!',
  barKey:
    'absolute top-1/2 right-[0.4375rem] grid size-10 -translate-y-1/2 place-items-center rounded-[calc(var(--radius)*0.85)] bg-(--button,var(--primary)) text-(--button-foreground,var(--primary-foreground)) motion-safe:transition-[translate,scale] motion-safe:duration-200 motion-safe:group-hover/bar:-translate-x-0.5 motion-safe:group-hover/bar:scale-104',
  // The edge is the text colour at 40%, at least 1px wide: `--border` is a hairline meant for
  // dividers and vanished on a muted section, and a theme with no border width left a bare link.
  outline:
    'border-[length:max(1px,var(--border-width))]! border-solid! border-[color-mix(in_oklab,var(--foreground)_40%,transparent)]! bg-transparent! text-(--foreground)! hover:bg-[color-mix(in_oklab,var(--foreground)_8%,transparent)]!',
  /** Ink on the page and its outline; the pointer swaps the two. */
  dark: 'border! border-solid! border-(--foreground)! bg-(--foreground)! text-(--background)! hover:bg-transparent! hover:text-(--foreground)!',
  line: 'border! border-solid! border-(--foreground)! bg-transparent! text-(--foreground)! hover:bg-(--foreground)! hover:text-(--background)!',
  large: 'h-14! px-6!',
  caps: 'font-(family-name:--font-heading)! uppercase! tracking-[0.01em]!',
  glow: 'shadow-[0_1.125rem_3.125rem_-1rem_color-mix(in_oklab,var(--primary)_92%,transparent)]',
  link: 'h-auto border-0! bg-transparent! px-0 text-(--foreground)! underline-offset-4 hover:underline',
}

/** shadcn's Input on the theme tokens. */
export const INPUT =
  'h-10 w-full min-w-0 rounded-(--radius) border-(length:--border-width) border-(--input) bg-transparent px-3 text-sm text-(--foreground) placeholder:text-(--muted-foreground)'

/** shadcn's Separator on the theme tokens. */
export const SEPARATOR = {
  solid: 'w-full shrink-0 border-0 border-t-(length:--border-width) border-solid border-(--border)',
  dashed:
    'w-full shrink-0 border-0 border-t-(length:--border-width) border-dashed border-(--border)',
}

/** The payment and badge pills (Figma: rounded-full, hairline, muted). */
export const PILL =
  'inline-flex h-7 items-center rounded-full border-(length:--border-width) border-(--border) px-3 text-xs text-(--muted-foreground)'

/** Typography presets (Shopify's Paragraph, Heading 1 to 6), on the theme's fonts. */
export const HEADING_SIZE = {
  h1: 'text-4xl leading-tight tracking-tight',
  h2: 'text-2xl leading-snug tracking-tight',
  h3: 'text-base leading-normal',
  h4: 'text-sm leading-normal',
  h5: 'text-xs leading-normal uppercase tracking-wide',
  h6: 'text-xs leading-normal',
  p: 'text-sm leading-relaxed font-normal',
}
/** A paragraph's other sizes, from a Text block's Size. */
export const TEXT_LOOK = {
  normal: '',
  lead: 'text-base leading-normal font-normal',
  /** As `lead` with more air between the lines, for a paragraph of several. */
  reading: 'text-base leading-[1.6] font-normal',
  /** Several paragraphs of a page, a full line apart, links in the accent colour. */
  page: 'text-base leading-[1.7] font-normal [&_p+p]:mt-4! [&_a]:text-(--primary)! [&_a]:underline-offset-3',
  /** As `page`, a little larger, its bold words in the full text colour. */
  story:
    'text-[clamp(1rem,0.95rem+0.2vw,1.125rem)] leading-[1.7] font-normal [&_p+p]:mt-4! [&_strong]:text-(--foreground)',
  caption: 'text-xs leading-normal font-normal tracking-[0.08em] uppercase',
  /** A short name in the heading font's capitals, at paragraph size. */
  label:
    'font-(family-name:--font-heading) text-sm leading-normal font-medium tracking-[0.01em] uppercase',
  /** A lighter, slightly larger `eyebrow`. */
  overline:
    'font-(family-name:--font-heading) text-xs leading-normal font-medium tracking-[0.12em] uppercase',
  /** The small line over a big tight title. */
  kicker:
    'font-(family-name:--font-heading) text-xs leading-normal font-semibold tracking-[0.08em] uppercase',
  /** Small print, as written. */
  small: 'text-xs leading-normal font-normal',
  compact: 'text-sm leading-normal font-normal [&_strong]:font-semibold!',
  /** One line of an announcement bar. */
  ticker: 'text-xs leading-normal font-medium tracking-[0.08em] uppercase',
  /** The same line as it is typed. */
  tickerPlain: 'text-xs leading-normal font-medium',
  /** A small card's name in the heading font's capitals, and the line under it. */
  cardTitle:
    'font-(family-name:--font-heading) text-[0.9375rem] leading-normal font-bold tracking-[0.02em] uppercase',
  cardText: 'text-[0.8125rem] leading-normal font-normal',
  itemTitle: 'text-[0.9375rem] leading-normal font-semibold tracking-[-0.01em]',
  /** Over a footer's words, as its menus' quiet headings. */
  columnTitle:
    'font-(family-name:--font-heading) text-xs leading-normal font-semibold tracking-[0.04em]',
  eyebrow:
    'font-(family-name:--font-heading) text-[0.6875rem] leading-normal font-semibold tracking-[0.12em] uppercase',
}
export type TypePreset = keyof typeof HEADING_SIZE
export const presetOf = (value: unknown, fallback: TypePreset): TypePreset =>
  typeof value === 'string' && value in HEADING_SIZE ? (value as TypePreset) : fallback

/** The copyright line with `{year}` and `{store}` filled in. */
export function copyrightText(text: string, year: number, store: string): string {
  return String(text ?? '')
    .replaceAll('{year}', String(year))
    .replaceAll('{store}', store)
}

/**
 * What a Menu block draws: its links; with none (no menu picked, or the store has no menu with
 * that handle), a muted "Pick a menu" hint in the editor and nothing at all on the live store,
 * so a heading never stands alone over an empty column.
 */
export function menuView(linkCount: number, editing: boolean): 'links' | 'hint' | 'hidden' {
  if (linkCount > 0) return 'links'
  return editing ? 'hint' : 'hidden'
}

/**
 * A section that works like a group (the Footer now; a later Header or Hero the same way): the
 * Group block's Layout settings on the section's own content, a Content width (Page: the centred
 * page box, `FOOTER_INNER`; Full: edge to edge) and top and bottom padding.
 */
export type SectionGroupProps = Pick<
  GroupLayoutProps,
  | 'direction'
  | 'gap'
  | 'align'
  | 'justify'
  | 'wrap'
  | 'stackOnPhone'
  | 'separator'
  | 'scrollOnPhone'
> & {
  /** `wide`: the 1440 px box with slim sides that imported themes use (Waimers' page width). */
  contentWidth?: 'page' | 'full' | 'wide' | undefined
  /**
   * A row drawn last block first (Image with text's "Picture on the right"); a row that stacks
   * keeps the saved order on a phone.
   */
  reverse?: boolean | undefined
  paddingTop?: SectionPadding | undefined
  paddingBottom?: SectionPadding | undefined
}

/** A section's top or bottom padding in px: one number everywhere, or a value per screen size. */
export type SectionPadding =
  | number
  | { mobile?: number | undefined; tablet?: number | undefined; desktop?: number | undefined }

const PADDING_SIDE = {
  top: {
    className: 'pt-(--bk-pt) md:pt-(--bk-pt-md) lg:pt-(--bk-pt-lg)',
    prop: 'paddingTop',
    name: '--bk-pt',
  },
  bottom: {
    className: 'pb-(--bk-pb) md:pb-(--bk-pb-md) lg:pb-(--bk-pb-lg)',
    prop: 'paddingBottom',
    name: '--bk-pb',
  },
} as const

/**
 * One side of a section's padding. A number is the inline style it always was; per screen size it
 * is a class reading one variable per breakpoint, each falling back to the smaller screen's.
 */
function sectionPadding(value: SectionPadding | undefined, side: 'top' | 'bottom'): Box {
  const { className, prop, name } = PADDING_SIDE[side]
  if (typeof value !== 'object' || value === null)
    return { className: '', style: { [prop]: rem(value, 240) } }
  const mobile = value.mobile ?? 0
  const tablet = value.tablet ?? mobile
  const desktop = value.desktop ?? tablet
  return {
    className,
    style: {
      [name]: rem(mobile, 240) ?? '0rem',
      [`${name}-md`]: rem(tablet, 240) ?? '0rem',
      [`${name}-lg`]: rem(desktop, 240) ?? '0rem',
    } as CSSProperties,
  }
}

/**
 * A section group's two boxes: `outer`, its width and top and bottom padding; `inner`, the flex
 * row or column its blocks sit in. Only classes that change something from a plain column are
 * written (no wrap, stretch and start are the browser's own), so a section saved before these
 * settings draws exactly the markup it drew before.
 */
export function sectionLayout(p: SectionGroupProps): { outer: Box; inner: Box } {
  const page = p.contentWidth !== 'full' && p.contentWidth !== 'wide'
  const top = sectionPadding(p.paddingTop, 'top')
  const bottom = sectionPadding(p.paddingBottom, 'bottom')
  const padding = { ...top.style, ...bottom.style }
  const box = p.contentWidth === 'wide' ? WIDE_INNER : FOOTER_INNER
  const width = page || p.contentWidth === 'wide' ? box.className : 'w-full'
  const inner = [
    'flex',
    DIRECTION[directionOf(p)],
    p.reverse && p.direction === 'row' ? REVERSE[directionOf(p)] : '',
    p.wrap ? 'flex-wrap' : '',
    p.align && p.align !== 'stretch' ? ALIGN[p.align] : '',
    p.justify && p.justify !== 'start' ? JUSTIFY[p.justify] : '',
  ]
  const gap = rem(p.gap, 240)
  const flow = flowExtras(p, directionOf(p), gap)
  return {
    outer: {
      className: [width, top.className, bottom.className].filter(Boolean).join(' '),
      style: width === 'w-full' ? padding : { ...box.style, ...padding },
    },
    inner: {
      className: [...inner, flow.className].filter(Boolean).join(' '),
      style: { gap, ...flow.style },
    },
  }
}
