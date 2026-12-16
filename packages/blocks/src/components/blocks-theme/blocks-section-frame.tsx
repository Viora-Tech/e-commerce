import type { ReactNode } from 'react'
import { customCssClass, type EntranceAnimation } from '../../section-settings'
import { safeHref } from '../../slot-types'
import SectionCustomCss from '../section-custom-css'
import SectionReveal from '../section-reveal'
import BlocksHeroBackdrop, { type BlocksHeroBackdropProps } from './blocks-hero-backdrop'
import BlocksSectionGroup from './blocks-section-group'
import { type SectionTone, toneVars } from './blocks-section-tone'
import {
  BK,
  type BlockColours,
  colourVars,
  hexColour,
  type SectionGroupProps,
} from './blocks-theme-styles'

/** The section settings every Blocks section shares beside its layout (`sectionGroupShape`). */
export type SectionLookProps = {
  /** A picture filling the section behind its blocks. */
  backgroundImage?: BlocksHeroBackdropProps['image']
  /** How dark the picture is made, 0 to 90 (per cent). */
  overlay?: number | undefined
  /** How the content comes in as it scrolls into view; nothing unless chosen. */
  entranceAnimation?: EntranceAnimation | undefined
  /** The merchant's own CSS, styling this section only. */
  customCss?: string | undefined
}

export type BlocksSectionFrameProps = SectionGroupProps &
  SectionLookProps & {
    id?: string | undefined
    /** The slot holding the section's groups and blocks. */
    content: unknown
    colours?: BlockColours | undefined
    /** The element the section is drawn as (`header` for the Header, `section` for most). */
    as?: 'section' | 'header' | 'div' | 'aside' | undefined
    /** `data-slot` on the root, which the canvas and tests find the section by. */
    slot: string
    tone?: SectionTone | undefined
    /** Paint the theme's muted surface instead of the page colour (a hero with no picture). */
    muted?: boolean | undefined
    /** The whole section opens this page (an announcement bar's link). */
    href?: string | undefined
    /** Extra classes on the root (sticky, a minimum height). */
    className?: string | undefined
    /** Drawn under the content, filling the section (a background image or video). */
    backdrop?: ReactNode
    /** Drawn after the content (a dismiss button). */
    trailing?: ReactNode
    /** Extra attributes on the root, such as `data-dismissible`. */
    data?: Record<`data-${string}`, string> | undefined
  }

/**
 * Any Blocks theme section but the Footer (which keeps its own frame so its markup never moves):
 * the theme's colours and fonts on the section's element, then its content laid out like a Group
 * (`BlocksSectionGroup`), with an optional backdrop under it and trailing controls after it.
 */
export default function BlocksSectionFrame({
  id,
  content,
  colours,
  as: Tag = 'section',
  slot,
  tone,
  muted,
  href,
  className,
  backdrop,
  trailing,
  data,
  backgroundImage,
  overlay,
  entranceAnimation = 'none',
  customCss = '',
  ...layout
}: BlocksSectionFrameProps) {
  // Render logic
  const fill = hexColour(colours?.background)
  const own = customCssClass(customCss)
  const link = safeHref(href)
  const group = <BlocksSectionGroup content={content} {...layout} />
  const picture = backdrop ?? (
    <BlocksHeroBackdrop image={backgroundImage} overlay={overlay ?? 0} lazy />
  )

  return (
    <Tag
      data-block-id={id}
      data-slot={slot}
      data-bk-root=""
      {...data}
      className={`relative ${muted ? 'bg-(--muted)' : 'bg-(--background)'} ${BK.body} ${className ?? ''}${own ? ` ${own}` : ''}`}
      style={{
        ...toneVars(tone),
        ...colourVars(colours),
        ...(fill ? { backgroundColor: fill } : {}),
      }}
    >
      {own ? <SectionCustomCss css={customCss} /> : null}
      {picture}
      {link ? (
        <a href={link} className="relative block text-inherit no-underline">
          {group}
        </a>
      ) : entranceAnimation !== 'none' ? (
        <SectionReveal animation={entranceAnimation} className="relative">
          {group}
        </SectionReveal>
      ) : (
        <div className="relative">{group}</div>
      )}
      {trailing}
    </Tag>
  )
}
