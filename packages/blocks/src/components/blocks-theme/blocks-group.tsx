import type { CSSProperties } from 'react'
import { asSlot, safeHref } from '../../slot-types'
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
  /** Space between its blocks on a phone (px); blank keeps the gap. */
  phoneGap?: number | undefined
  /** On a phone its blocks and their words sit in the middle, across the whole width. */
  phoneCenter?: boolean | undefined
  /** A thicker quiet line down its left edge, over its border. */
  stripe?: boolean | undefined
  /** A light in the accent colour that keeps going round its edge. */
  beam?: boolean | undefined
}

const PHONE_PADDING = {
  top: 'max-md:pt-(--bk-phone-pad)!',
  bottom: 'max-md:pb-(--bk-phone-pad)!',
  left: 'max-md:pl-(--bk-phone-pad)!',
  right: 'max-md:pr-(--bk-phone-pad)!',
}
const PHONE_CENTER = 'max-md:items-center! max-md:text-center'
const PHONE_GAP = 'max-md:gap-(--bk-phone-gap)!'

/** The phone space as a rem variable and the classes for the sides it replaces; none if unset. */
function phoneSpace(px: number | undefined, padding: GroupLayoutProps['padding']) {
  if (typeof px !== 'number') return null
  const has = (side: keyof typeof PHONE_PADDING) =>
    (typeof padding === 'number' ? padding : (padding?.[side] ?? 0)) > 0
  const sides = (['top', 'bottom', 'left', 'right'] as const).filter(has)
  return {
    className: sides.map((s) => PHONE_PADDING[s]).join(' '),
    style: { '--bk-phone-pad': `${clamp(px) / 16}rem` } as CSSProperties,
  }
}
const clamp = (px: number) => Math.max(0, Math.min(px, 200))
/** Drawn over the border as a ring: a turning sweep of colour, masked to the edge. */
const BEAM =
  "relative before:pointer-events-none before:absolute before:-inset-px before:rounded-[inherit] before:p-[0.09375rem] before:content-[''] before:[background:conic-gradient(from_var(--bk-beam-angle),transparent_0_76%,var(--primary)_90%,var(--ring)_100%)] before:[mask:linear-gradient(#000_0_0)_content-box_exclude,linear-gradient(#000_0_0)] motion-safe:before:animate-[bk-beam_4.5s_linear_infinite]"
const STRIPE =
  'border-l-[0.1875rem]! border-l-[color-mix(in_srgb,var(--foreground)_22%,transparent)]!'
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
  phoneGap,
  phoneCenter,
  stripe,
  beam,
  ...layout
}: BlocksGroupProps) {
  // Render logic
  const Content = asSlot(content)
  const { box: place, inner } = groupLayout(layout)
  const phone = phoneSpace(phonePadding, layout.padding)
  const extra = [
    frosted ? FROSTED : '',
    keepWidth ? 'shrink-0' : '',
    phoneCenter ? 'max-md:max-w-none!' : '',
    phone?.className ?? '',
    stripe ? STRIPE : '',
    beam ? BEAM : '',
  ]
    .filter(Boolean)
    .join(' ')
  const box = extra
    ? { className: `${place.className} ${extra}`, style: { ...place.style, ...phone?.style } }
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
    <Content
      className={flow}
      style={gap ? { ...inner.style, ...gap } : inner.style}
      minEmptyHeight={48}
    />
  )

  return href ? (
    <a
      href={href}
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
