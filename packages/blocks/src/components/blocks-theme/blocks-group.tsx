import type { CSSProperties } from 'react'
import { asSlot, safeHref } from '../../slot-types'
import { schemeBox } from '../blocks-kit/scheme'
import {
  type GroupGlow,
  glowClass,
  SURFACE,
  SURFACE_RADIUS,
  type Surface,
  surfaceOf,
} from './blocks-look-styles'
import { type GroupLayoutProps, groupLayout } from './blocks-theme-styles'

export type BlocksGroupProps = GroupLayoutProps & {
  id?: string | undefined
  /** The slot holding the group's blocks (a render function at render time). */
  content: unknown
  /** Block link: the whole group opens this page. */
  link?: string | undefined
  /** What is behind shows through its background, blurred. */
  frosted?: boolean | undefined
  /** Keeps its own width in a row that runs out of room. */
  keepWidth?: boolean | undefined
  /** On a phone, the space inside on the sides that have any (px); blank keeps the padding. */
  phonePadding?: number | undefined
  /** As `phonePadding`, for the left and right alone; blank follows it. */
  phoneSidePadding?: number | undefined
  /** As `phonePadding`, for the bottom alone; blank follows it. */
  phoneBottomPadding?: number | undefined
  /** Space between its blocks on a phone (px); blank keeps the gap. */
  phoneGap?: number | undefined
  /** On a phone its blocks and their words sit in the middle, across the whole width. */
  phoneCenter?: boolean | undefined
  /** Its max width is for larger screens. */
  phoneWide?: boolean | undefined
  /** A thicker quiet line down its left edge, over its border. */
  stripe?: boolean | undefined
  /** A letter or a place ("S", "1") on an accent square in its top left corner. */
  mark?: string | undefined
  /** A light in the accent colour that keeps going round its edge. */
  beam?: boolean | undefined
  /** A card or a panel: the scheme's surface colour, a hairline, round corners, a soft shadow. */
  surface?: Surface | 'none' | undefined
  /** A faint light of the accent colour in it, from this side. */
  glow?: GroupGlow | 'none' | undefined
  /** A colour scheme of its own (`scheme-1` …), painting its box; blank keeps the section's. */
  scheme?: string | undefined
  /** The screens it is drawn on; every one unless chosen. */
  showOn?: keyof typeof SHOW_ON | undefined
  /** What a linked group does when pointed at. */
  hover?: 'none' | 'lift' | 'raise' | 'underline' | undefined
  /** Its link opens in a new tab. */
  newTab?: boolean | undefined
}

/** Screens by width: a phone (under 48rem), a tablet, a computer (64rem and up). */
const SHOW_ON = {
  all: '',
  phone: 'md:hidden',
  phoneTablet: 'lg:hidden',
  tabletUp: 'max-md:hidden',
  computer: 'max-lg:hidden',
}
const LIFT =
  'motion-safe:transition-[border-color,background-color,translate] motion-safe:duration-300 hover:border-[color-mix(in_srgb,var(--primary)_55%,transparent)]! hover:bg-[color-mix(in_srgb,var(--primary)_5%,transparent)] motion-safe:hover:-translate-y-0.5'

/** Rises on the same colours; an arrow at its end moves on a little. */
const RAISE =
  'group/raise motion-safe:transition-[border-color,translate] motion-safe:duration-[240ms] hover:border-[color-mix(in_srgb,var(--foreground)_15%,transparent)]! motion-safe:hover:-translate-y-[0.1875rem] motion-safe:[&_[data-slot=icon]:last-child]:transition-transform motion-safe:hover:[&_[data-slot=icon]:last-child]:translate-x-1'

const PHONE_PADDING = {
  top: 'max-md:pt-(--bk-phone-pad)!',
  bottom: 'max-md:pb-(--bk-phone-pad)!',
  left: 'max-md:pl-(--bk-phone-pad)!',
  right: 'max-md:pr-(--bk-phone-pad)!',
}
const PHONE_SIDE: Record<string, string> = {
  left: 'max-md:pl-(--bk-phone-side)!',
  right: 'max-md:pr-(--bk-phone-side)!',
}
const PHONE_BOTTOM = 'max-md:pb-(--bk-phone-bottom)!'
/** A logo keeps to the start of its group; here it goes to the middle with the rest. */
const PHONE_CENTER = 'max-md:items-center! max-md:text-center max-md:[&>a.self-start]:self-center'
const PHONE_GAP = 'max-md:gap-(--bk-phone-gap)!'

/** The phone space as a rem variable and the classes for the sides it replaces; none if unset. */
function phoneSpace(
  px: number | undefined,
  side: number | undefined,
  bottom: number | undefined,
  padding: GroupLayoutProps['padding'],
) {
  if (typeof px !== 'number') return null
  const own = typeof side === 'number'
  const low = typeof bottom === 'number'
  const has = (s: keyof typeof PHONE_PADDING) =>
    (typeof padding === 'number' ? padding : (padding?.[s] ?? 0)) > 0
  const sides = (['top', 'bottom', 'left', 'right'] as const).filter(has)
  return {
    className: sides
      .map((s) =>
        s === 'bottom' && low ? PHONE_BOTTOM : (own && PHONE_SIDE[s]) || PHONE_PADDING[s],
      )
      .join(' '),
    style: {
      '--bk-phone-pad': `${clamp(px) / 16}rem`,
      ...(low ? { '--bk-phone-bottom': `${clamp(bottom) / 16}rem` } : {}),
      ...(own ? { '--bk-phone-side': `${clamp(side) / 16}rem` } : {}),
    } as CSSProperties,
  }
}
const clamp = (px: number) => Math.max(0, Math.min(px, 200))
/** Drawn over the border as a ring: a turning sweep of colour, masked to the edge. */
const BEAM =
  "relative before:pointer-events-none before:absolute before:-inset-px before:rounded-[inherit] before:p-[0.09375rem] before:content-[''] before:[background:conic-gradient(from_var(--bk-beam-angle),transparent_0_76%,var(--primary)_90%,var(--ring)_100%)] before:[mask:linear-gradient(#000_0_0)_content-box_exclude,linear-gradient(#000_0_0)] motion-safe:before:animate-[bk-beam_4.5s_linear_infinite]"
const STRIPE =
  'border-l-[0.1875rem]! border-l-[color-mix(in_srgb,var(--foreground)_22%,transparent)]!'
const MARK = {
  /** A badge in the same corner (a product card's) moves out from under it. */
  group: 'relative [&_[data-slot=badge]]:ms-[2.625rem]!',
  square:
    'absolute top-3 left-3 z-[4] grid h-9 min-w-9 place-items-center rounded-(--radius) bg-(--primary) px-2 font-(family-name:--font-heading) text-base leading-none font-bold tracking-[0.04em] text-(--background)',
}
const FROSTED = 'backdrop-blur-lg backdrop-saturate-150'

/**
 * A Blocks theme group: a flex row or column of any blocks and groups, nestable to any depth
 * (Shopify Horizon's group block). The canvas finds it by `data-block-id`.
 */
export default function BlocksGroup({
  id,
  content,
  link,
  frosted,
  keepWidth,
  phonePadding,
  phoneSidePadding,
  phoneBottomPadding,
  phoneGap,
  phoneCenter,
  phoneWide,
  stripe,
  mark,
  beam,
  surface,
  glow,
  scheme,
  showOn = 'all',
  hover,
  newTab,
  ...layout
}: BlocksGroupProps) {
  // Render logic
  const Content = asSlot(content)
  const paint = schemeBox(scheme)
  const card = surfaceOf(surface)
  const corner = typeof mark === 'string' ? mark.trim() : ''
  const { box: place, inner } = groupLayout({
    ...layout,
    filled: paint.className !== '',
    themeRadius: card && SURFACE_RADIUS[card],
  })
  const phone = phoneSpace(phonePadding, phoneSidePadding, phoneBottomPadding, layout.padding)
  const extra = [
    frosted ? FROSTED : '',
    keepWidth ? 'shrink-0' : '',
    phoneCenter || phoneWide ? 'max-md:max-w-none!' : '',
    phone?.className ?? '',
    stripe ? STRIPE : '',
    corner ? MARK.group : '',
    beam ? BEAM : '',
    card ? SURFACE[card] : '',
    glowClass(glow),
    SHOW_ON[showOn] ?? '',
    hover === 'lift'
      ? LIFT
      : hover === 'raise'
        ? RAISE
        : hover === 'underline'
          ? 'hover:underline'
          : '',
    // A card in a scheme of its own is painted with that scheme's surface.
    paint.className
      ? `${paint.className} ${card ? '' : 'bg-(--background)'} text-(--foreground)`
      : '',
  ]
    .filter(Boolean)
    .join(' ')
  const box = extra
    ? {
        className: `${place.className} ${extra}`,
        style: { ...paint.style, ...place.style, ...phone?.style },
      }
    : place
  const gap =
    typeof phoneGap === 'number'
      ? ({ '--bk-phone-gap': `${clamp(phoneGap) / 16}rem` } as CSSProperties)
      : null
  const flow = [inner.className, gap ? PHONE_GAP : '', phoneCenter ? PHONE_CENTER : '']
    .filter(Boolean)
    .join(' ')
  const href = safeHref(link)
  const body = (
    <>
      {corner ? <span className={MARK.square}>{corner}</span> : null}
      <Content
        className={flow}
        style={gap ? { ...inner.style, ...gap } : inner.style}
        minEmptyHeight={48}
      />
    </>
  )

  return href ? (
    <a
      href={href}
      {...(newTab ? { target: '_blank', rel: 'noopener noreferrer' } : {})}
      data-block-id={id}
      data-slot="group"
      className={`block text-inherit no-underline ${box.className}`}
      style={box.style}
    >
      {body}
    </a>
  ) : (
    <div data-block-id={id} data-slot="group" className={box.className} style={box.style}>
      {body}
    </div>
  )
}
