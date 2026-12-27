/**
 * Our `ImageBanner` section (packages/blocks/src/components/sections/image-banner.tsx inside
 * `framed`) on a plain page. Null when it draws something this port does not (see `frameHtml`,
 * `pictureHtml`; a focal point other than the centre; Lexical text).
 */
import { richtextHtml } from '@commerce/blocks/richtext-html'
import { esc } from '../main-product/html'
import { frameHtml } from './frame'
import { pictureHtml } from './picture'

type Rec = Record<string, unknown>
const rec = (v: unknown): Rec | null =>
  typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Rec) : null
const str = (v: unknown) => (typeof v === 'string' ? v : '')

/** `safeHref` (packages/blocks/src/slot-types.ts). */
export function safeHref(href: unknown): string | null {
  if (typeof href !== 'string') return null
  const h = href.trim()
  // biome-ignore lint/suspicious/noControlCharactersInRegex: refusing control characters is the point.
  if (/[\u0000-\u001f\u007f]/.test(h)) return null
  if (/^\/(?![/\\])/.test(h) || /^#[\w-]*$/.test(h)) return h
  if (/^(https?:\/\/|mailto:|tel:)/i.test(h)) return h
  return null
}

/** The section's `defaultProps` (library.tsx), under the saved props as `renderBlock` merges them. */
const DEFAULTS = {
  settings: {
    layout: { contentWidth: 'normal', alignment: 'center', gap: 0 },
    spacing: {
      paddingTop: { mobile: 0, tablet: 0, desktop: 0 },
      paddingBottom: { mobile: 0, tablet: 0, desktop: 0 },
    },
  },
  image: { url: '', alt: '' },
  eyebrow: 'New season',
  heading: 'Built for the grind',
  text: 'Glass pads, skates and grips tuned by players.',
  button: { label: 'Shop the range', href: '/collections/all' },
  secondaryButton: { label: 'See all', href: '/collections/all' },
  height: 'medium',
  align: 'left',
  overlay: 30,
}

/** The rich text a `HeroCopy` writes (`RichCopy`), or null when it is not a plain stored string. */
function richCopy(value: unknown, className: string): string | null {
  if (value === null || value === undefined || value === false) return ''
  if (typeof value !== 'string') return null
  if (!value.trim()) return ''
  if (value.trimStart().startsWith('{')) return null
  const html = richtextHtml(value)
  return html ? `<div class="${className}">${html}</div>` : ''
}

type Link = { label: string; href: string; newTab: boolean }

const linkOf = (v: unknown): Link | null => {
  const r = rec(v)
  if (!r) return null
  return { label: str(r.label), href: str(r.href), newTab: r.newTab === true }
}

export function imageBannerHtml(props: Rec, aboveFold: boolean): string | null {
  if (props._hidden === true) return ''
  if (props._showOn !== undefined) return null
  const p: Rec = { ...DEFAULTS, ...props }
  const frame = frameHtml(p)
  if (!frame) return null
  const height = str(p.height)
  const align = str(p.align)
  if (!['small', 'medium', 'large'].includes(height)) return null
  if (!['left', 'center', 'right'].includes(align)) return null
  if (typeof p.overlay !== 'number') return null
  const overlay = Math.min(90, Math.max(0, p.overlay)) / 100
  for (const k of ['eyebrow', 'heading'] as const) if (typeof p[k] !== 'string') return null

  const image = rec(p.image)
  let media = ''
  if (image && str(image.url)) {
    const focal = rec(image.focal)
    if (focal && !(focal.x === 50 && focal.y === 50)) return null
    const pic = pictureHtml(
      {
        url: str(image.url),
        variants: rec(image.variants) as never,
        thumbhash: typeof image.thumbhash === 'string' ? image.thumbhash : null,
        width: typeof image.width === 'number' ? image.width : null,
      },
      {
        alt: str(image.alt),
        className: 'image-banner__media',
        fill: true,
        sizes: '100vw',
        loading: aboveFold ? 'eager' : 'lazy',
        fetchPriority: aboveFold ? 'high' : undefined,
      },
    )
    if (pic === null) return null
    media = pic
  }

  const text = richCopy(p.text, 'hero-copy__text')
  if (text === null) return null
  const primary = linkOf(p.button)
  if (!primary) return null
  primary.href = safeHref(primary.href) ?? '/collections/all'
  const secondary = linkOf(p.secondaryButton)
  const buttons = [
    { link: primary, variant: 'btn--primary' },
    { link: secondary, variant: 'btn--secondary' },
  ].filter((b) => b.link?.label)
  const buttonsHtml =
    buttons.length > 0
      ? `<div class="hero-copy__buttons">${buttons
          .map(
            ({ link, variant }) =>
              `<a class="btn ${variant} hero-copy__button" href="${esc(safeHref(link?.href) ?? '#')}"${link?.newTab ? ' target="_blank" rel="noopener noreferrer"' : ''}>${esc(link?.label ?? '')}</a>`,
          )
          .join('')}</div>`
      : ''
  const eyebrow = str(p.eyebrow)
  const heading = str(p.heading)
  const copy = `<div class="hero-copy hero-copy--display${align === 'left' ? '' : ` hero-copy--${align}`}"><div class="hero-copy__heading-block">${eyebrow ? `<p class="hero-copy__eyebrow">${esc(eyebrow)}</p>` : ''}${heading ? `<h2 class="hero-copy__heading">${esc(heading)}</h2>` : ''}${text}</div>${buttonsHtml}</div>`
  return `${frame.open}<div class="image-banner image-banner--${height} image-banner--${align}" style="--banner-overlay:${overlay}">${media}<div class="image-banner__content page-width">${copy}</div></div>${frame.close}`
}
