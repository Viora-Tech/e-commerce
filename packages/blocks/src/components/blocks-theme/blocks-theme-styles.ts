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
  borderColor?: string | undefined
  background?: string | undefined
  radius?: string | number | undefined
}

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
  const border = hexColour(p.borderColor)
  const background = hexColour(p.background)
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

/** shadcn's Button variants, on the theme tokens. */
export const BUTTON = {
  base: 'inline-flex h-10 shrink-0 items-center justify-center gap-2 rounded-(--radius) px-4 text-sm font-medium whitespace-nowrap no-underline transition-[background-color,border-color,color,opacity] disabled:pointer-events-none disabled:opacity-50',
  default: 'bg-(--primary) text-(--primary-foreground) hover:opacity-90',
  outline:
    'border-(length:--border-width) border-(--border) bg-transparent text-(--foreground) hover:bg-(--muted)',
  link: 'h-auto px-0 text-(--foreground) underline-offset-4 hover:underline',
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
