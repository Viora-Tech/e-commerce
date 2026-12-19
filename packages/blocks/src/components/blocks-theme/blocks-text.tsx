import type { ReactNode } from 'react'
import RichCopy from '../rich-copy'
import { BK, HEADING_SIZE, presetOf, TEXT_LOOK, type TypePreset } from './blocks-theme-styles'

export type BlocksTextProps = {
  id?: string | undefined
  /** Richtext HTML (bold, italic, lists, links). */
  body: ReactNode | object
  /** Typography preset; Paragraph (muted body copy, the footer's tagline) by default. */
  preset?: TypePreset | undefined
  /** Paragraph colour: soft (the muted text colour, the default), the text colour the accent or a mix. */
  tone?: 'muted' | 'full' | 'accent' | 'tint' | 'faint' | undefined
  /** A paragraph's size: larger, small spaced capitals, or smaller bold ones. */
  look?: keyof typeof TEXT_LOOK | undefined
  /** A small dot in its colour before the words, breathing slowly. */
  dot?: boolean | undefined
}

const DOT =
  "flex items-center gap-2 before:size-1.5 before:shrink-0 before:rounded-full before:bg-current before:content-[''] motion-safe:before:animate-[pulse_2.6s_ease-in-out_infinite]"

/**
 * Bullets and numbers for the toolbar's lists. `!`: the theme's base reset (`styles/base.css`,
 * `ul, ol { list-style: none }` and `* { margin: 0 }`) is not in a layer, so it beats a plain utility.
 */
const LISTS = '[&_li]:ml-5! [&_ol]:list-decimal! [&_ul]:list-disc!'

const TONE = {
  muted: '',
  full: 'text-(--foreground)',
  accent: 'text-(--primary)',
  /** Quieter than soft, for a date or a small label. */
  faint: 'text-[color-mix(in_srgb,var(--muted-foreground)_75%,var(--background))]',
  /** The text colour with a third of the accent in it. */
  tint: 'text-[color-mix(in_oklab,var(--primary)_35%,var(--foreground))]',
}

/** Rich text in the theme's body font; a heading preset draws it in the heading font. */
export default function BlocksText({ id, body, preset, tone, look, dot }: BlocksTextProps) {
  // Render logic
  const type = presetOf(preset, 'p')
  const paragraph = (look && TEXT_LOOK[look]) || HEADING_SIZE.p
  const colour = (tone && TONE[tone]) || BK.muted
  const classes = type === 'p' ? `${paragraph} ${colour}` : `${BK.heading} ${HEADING_SIZE[type]}`

  return (
    <div
      data-block-id={id}
      className={`${classes} ${LISTS} [&_a]:underline [&_p]:m-0 [&_p+p]:mt-2${dot ? ` ${DOT}` : ''}`}
    >
      <RichCopy value={body} />
    </div>
  )
}
