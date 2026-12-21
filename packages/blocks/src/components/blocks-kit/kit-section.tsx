import { KitStarField } from '@commerce/blocks/parts'
import { BACKDROP_SIZES, type SizedImage } from '../../sized-copy'
import BlocksSectionFrame from '../blocks-theme/blocks-section-frame'
import type { SectionGroupProps } from '../blocks-theme/blocks-theme-styles'
import Picture from '../picture'
import { schemeBox } from './scheme'

export type KitSectionProps = SectionGroupProps & {
  id?: string | undefined
  content: unknown
  /** A colour scheme id (`scheme-1` …), or blank for the page's colours. */
  scheme: string
  /** A picture filling the section behind its blocks, with a dark wash over it (0 to 90 %). */
  backdrop?: SizedImage | undefined
  wash: number
  /** The wash is dark (the default) or the section's own colour. */
  washTone?: 'dark' | 'page' | undefined
  /** Small stars rising slowly behind the blocks. */
  stars?: boolean | undefined
  /** The picture is a stage nearly as tall as the window, its words in white at the bottom left. */
  stage?: boolean | undefined
  /** At least this tall, in rem steps (`none` keeps the content's height). */
  minHeight: 'none' | 'half' | 'screen'
  /** A hairline across the full width above and below (a slim strip between two bands). */
  lines?: boolean | undefined
  /** Rounded top corners over the section above, as a coloured band wears them. */
  crest?: boolean | undefined
  /** A rounded, outlined panel that stops a little short of both sides of the window. */
  inset?: boolean | undefined
  /** Its first pixels sit behind a floating header (`blocks-header-float-styles.ts`). */
  behindHeader?: boolean | undefined
  /** Its colour carries on a little below it, behind the next section's rounded top corners. */
  underlap?: boolean | undefined
  /** Not drawn at all while there is no review card in it. */
  needsReviews?: boolean | undefined
  editing?: boolean | undefined
}

const PLAIN_URL = /^(https?:\/\/|\/(?![/\\]))[^\s"'<>]*$/
/**
 * The hairlines. The width falls back to 1px: inside an imported theme's page (the Waimers draft)
 * the Blocks tokens are not on the root, and a bare `var(--border-width)` drew 3px (`medium`).
 */
const LINES = 'border-y-[length:var(--border-width,0.0625rem)] border-(--border)'
/** The corners grow with the window, 16 to 30 px; what is inside stays inside them. */
const CREST = 'rounded-t-[clamp(1rem,1.578vw,1.875rem)] overflow-clip'
const INSET =
  'mx-2! overflow-clip rounded-[calc(var(--radius)*2)] border-[length:var(--border-width,0.0625rem)] border-solid border-(--border) md:mx-3!'
/** As far up as a floating bar is tall, with half the gap above it. */
const BEHIND_HEADER = '-mt-16! md:-mt-18!'
const UNDERLAP =
  "after:pointer-events-none after:absolute after:inset-x-0 after:top-full after:h-[clamp(1rem,1.578vw,1.875rem)] after:bg-(--background) after:content-['']"
/** Review cards are the only articles a section draws. */
const WITH_REVIEWS = 'not-has-[article]:hidden'
/** Its shade is dark under the words and clears to the other side; on a phone it rises from the foot. */
const STAGE = {
  box: 'overflow-clip rounded-b-[calc(var(--radius)*2)]',
  root: 'flex min-h-[max(38rem,92svh)] flex-col justify-end bg-[#0a0a0a]! md:min-h-[max(36rem,calc(100svh-3.5rem))]',
  /** Deep enough behind the words at every width for a bright picture; they end near the middle. */
  shade:
    'absolute inset-0 bg-[linear-gradient(to_top,rgb(10_10_10/0.96)_8%,rgb(10_10_10/0.78)_52%,rgb(10_10_10/0.66))] md:bg-[linear-gradient(90deg,rgb(10_10_10/0.94)_0%,rgb(10_10_10/0.74)_60%,rgb(10_10_10/0.62)_80%,rgb(10_10_10/0.2)),linear-gradient(to_top,rgb(10_10_10/0.55),transparent_30%),linear-gradient(to_bottom,rgb(10_10_10/0.5),transparent_20%)] xl:bg-[linear-gradient(90deg,rgb(10_10_10/0.94)_0%,rgb(10_10_10/0.74)_36%,rgb(10_10_10/0.62)_56%,rgb(10_10_10/0.1)_80%,transparent),linear-gradient(to_top,rgb(10_10_10/0.55),transparent_30%),linear-gradient(to_bottom,rgb(10_10_10/0.5),transparent_20%)]',
}
const HEIGHT = { none: '', half: 'min-h-[50svh]', screen: 'min-h-svh' }

/**
 * A blank section that is a group (the Blocks shape): any groups and blocks in a page-width or
 * full-width row or column, on a colour scheme, with an optional backdrop picture. Converted
 * theme sections (Waimers' first) are trees of groups and blocks inside one of these.
 */
export default function KitSection({
  id,
  content,
  scheme,
  backdrop,
  wash,
  washTone,
  stars,
  stage,
  minHeight,
  lines,
  crest,
  inset,
  behindHeader,
  underlap,
  needsReviews,
  editing,
  ...layout
}: KitSectionProps) {
  // Render logic
  const box = schemeBox(scheme)
  const wrap = [
    box.className,
    needsReviews && !editing ? WITH_REVIEWS : '',
    crest ? CREST : '',
    inset ? INSET : '',
    behindHeader ? BEHIND_HEADER : '',
    stage ? STAGE.box : '',
  ]
  const url = backdrop?.url && PLAIN_URL.test(backdrop.url) ? backdrop.url : null
  const sky = stars ? <KitStarField /> : null
  const tall = stage === true && url !== null
  const dim = Math.max(0, Math.min(90, Number(wash) || 0)) / 100

  return (
    <div className={wrap.filter(Boolean).join(' ')} style={box.style}>
      <BlocksSectionFrame
        id={id}
        slot="kit-section"
        content={content}
        className={`${tall ? STAGE.root : (HEIGHT[minHeight] ?? '')} ${lines ? LINES : ''} ${underlap ? UNDERLAP : ''}`.trim()}
        tone={tall ? 'media' : undefined}
        backdrop={
          url ? (
            <div aria-hidden className="absolute inset-0 overflow-hidden">
              <Picture
                image={{ url, alt: '', variants: backdrop?.variants }}
                alt=""
                fill
                placeholder={false}
                loading={tall ? 'eager' : 'lazy'}
                sizes={BACKDROP_SIZES}
                className="size-full! object-cover"
              />
              {tall ? (
                <div className={STAGE.shade} />
              ) : dim > 0 ? (
                <div
                  className={`absolute inset-0 ${washTone === 'page' ? 'bg-(--background)' : 'bg-black'}`}
                  style={{ opacity: dim }}
                />
              ) : null}
              {sky}
            </div>
          ) : (
            sky
          )
        }
        {...layout}
      />
    </div>
  )
}
