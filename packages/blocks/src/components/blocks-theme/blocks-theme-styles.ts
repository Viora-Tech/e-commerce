/**
 * The Blocks theme's shared class strings and the group layout (`groupLayout`): every group and
 * block reads only the theme tokens (`--background`, `--foreground`, `--primary`, `--border`,
 * `--radius`, `--font-heading`, `--font-body`, from `blocksTokenVars` in core), so a few Theme
 * settings restyle all of them. Kept whole here so Tailwind finds them (`*-styles.ts` is scanned).
 * Pure.
 */
import type { CSSProperties } from 'react'

export type GroupLayoutProps = {
  direction?: 'row' | 'column' | undefined
  gap?: number | undefined
  align?: 'start' | 'center' | 'end' | 'stretch' | undefined
  justify?: 'start' | 'center' | 'end' | 'between' | undefined
  wrap?: boolean | undefined
  padding?: number | undefined
  stackOnPhone?: boolean | undefined
  grow?: boolean | undefined
  maxWidth?: number | undefined
  /** Older saved groups kept their colours at the top level; `colours` wins. */
  borderColor?: string | undefined
  background?: string | undefined
  radius?: string | number | undefined
  colours?: BlockColours | undefined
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
  BlocksHeading: ['text'],
  BlocksText: ['text'],
  BlocksButton: ['button', 'buttonText'],
  BlocksMenu: ['text'],
  BlocksLogo: ['text'],
  BlocksSocialIcons: ['text'],
  BlocksEmailSignup: ['button', 'buttonText', 'input'],
  BlocksCopyright: ['text'],
  BlocksPaymentIcons: ['text', 'pill'],
  BlocksDivider: ['line'],
}

/**
 * A block's colour overrides as the theme tokens they replace, set on the block's own root so
 * everything inside repaints: text sets `--foreground` (and the muted text), the button its
 * `--primary` pair, the input `--input`, a line, pill or border `--border`. Bad or empty values
 * are left out, so the theme's colours show.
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
  if (button) vars['--primary'] = button
  const buttonText = c('buttonText')
  if (buttonText) vars['--primary-foreground'] = buttonText
  const input = c('input')
  if (input) vars['--input'] = input
  return vars as CSSProperties
}

/**
 * The footer's content box, Figma 704:109532: 1280 px of content between 80 px sides on a
 * 1440 px page, centred on wider ones. `margin-inline` is inline because the base reset
 * (`* { margin: 0 }`, outside Tailwind's layers) beats `mx-auto`, which left the box stuck to the
 * left with an empty strip on the right.
 */
export const FOOTER_INNER = {
  className: 'w-full max-w-[90rem] px-5 md:px-10 lg:px-20',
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

const rem = (px: number | undefined, max: number): string | undefined =>
  typeof px === 'number' && Number.isFinite(px) && px > 0
    ? `${Number((Math.min(px, max) / 16).toFixed(4))}rem`
    : undefined

/** A colour a merchant typed: `#RGB`, `#RRGGBB` or `#RRGGBBAA`, else nothing. */
export const hexColour = (value: unknown): string | undefined =>
  typeof value === 'string' &&
  /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.test(value.trim())
    ? value.trim()
    : undefined

/** A radius override in px; empty (or not a number) keeps the theme's `--radius`. */
function radiusOf(value: unknown): string {
  const n = typeof value === 'number' ? value : Number.parseFloat(String(value ?? ''))
  return Number.isFinite(n) && String(value ?? '').trim() !== ''
    ? `${Number((Math.max(0, Math.min(n, 64)) / 16).toFixed(4))}rem`
    : 'var(--radius)'
}

type Box = { className: string; style: CSSProperties }

/**
 * A group's two boxes: `box`, its place in the parent (fills the space left on tablet and up,
 * never past its max width) and its optional frame (border, background, radius overrides,
 * padding); `inner`, the flex row or column its blocks sit in. A row stacks into a column on a
 * phone unless "Stack on phone" is off.
 */
export function groupLayout(p: GroupLayoutProps): { box: Box; inner: Box } {
  const row = p.direction === 'row'
  const direction = row ? (p.stackOnPhone === false ? 'row' : 'stacked') : 'column'
  const border = hexColour(p.colours?.border) ?? hexColour(p.borderColor)
  const background = hexColour(p.colours?.background) ?? hexColour(p.background)
  const inner = [
    'flex min-w-0',
    DIRECTION[direction],
    p.wrap ? 'flex-wrap' : 'flex-nowrap',
    ALIGN[p.align ?? 'stretch'] ?? ALIGN.stretch,
    JUSTIFY[p.justify ?? 'start'] ?? JUSTIFY.start,
  ].join(' ')
  return {
    box: {
      className: ['min-w-0', p.grow ? 'md:flex-1' : ''].filter(Boolean).join(' '),
      style: {
        ...colourVars({ ...p.colours, border, background }),
        padding: rem(p.padding, 200),
        maxWidth: rem(p.maxWidth, 2400),
        ...(border ? { border: `var(--border-width, 1px) solid ${border}` } : {}),
        ...(background ? { backgroundColor: background } : {}),
        ...(border || background ? { borderRadius: radiusOf(p.radius) } : {}),
      },
    },
    inner: { className: inner, style: { gap: rem(p.gap, 200) } },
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
  default: 'border-0! bg-(--primary)! text-(--primary-foreground)! hover:opacity-90',
  outline:
    'border-(length:--border-width)! border-solid! border-(--border)! bg-transparent! text-(--foreground)! hover:bg-(--muted)!',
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

export const HEADING_SIZE = {
  h1: 'text-4xl leading-tight tracking-tight',
  h2: 'text-2xl leading-snug tracking-tight',
  h3: 'text-base leading-normal',
}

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
