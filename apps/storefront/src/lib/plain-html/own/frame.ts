/**
 * `<SectionFrame settings>` (packages/blocks/src/components/section-frame.tsx) around one of our
 * own sections, for the settings a theme section usually keeps: colour scheme, padding, content
 * width, alignment, gap and anchor. Null (the page goes to React) for the rest: a background
 * colour or picture, corners, border, shadow, hiding on a device, custom CSS, an entrance
 * animation or an A/B test, which this port does not draw yet.
 *
 * The settings are read as `migrateSectionSettings` merges them, with the section's own
 * defaults first (`defaultSectionSettings`, 48px padding unless the section says otherwise).
 */

type Rec = Record<string, unknown>
const rec = (v: unknown): Rec | null =>
  typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Rec) : null

const SCHEME_ID = /^[a-z0-9-]{1,40}$/
const ANCHOR_ID = /^[a-z][a-z0-9-]{0,40}$/i

const WIDTH_CLASS: Record<string, string> = {
  narrow: 'max-w-[48rem]',
  normal: '',
  wide: 'max-w-[90rem]',
  full: 'max-w-none',
}
const ALIGN_CLASS: Record<string, string> = {
  left: 'items-start text-left',
  center: 'items-center text-center',
  right: 'items-end text-right',
}

export type FrameDefaults = { scheme?: string; padTop?: number; padBottom?: number }

/** The frame's opening tags and its close, or null when the settings need React. */
export function frameHtml(
  props: Rec,
  defaults: FrameDefaults = {},
): { open: string; close: string } | null {
  const legacyScheme =
    typeof props.scheme === 'string' && SCHEME_ID.test(props.scheme) ? props.scheme : undefined
  const legacyTop = typeof props.padTop === 'number' ? props.padTop : undefined
  const legacyBottom = typeof props.padBottom === 'number' ? props.padBottom : undefined
  const s = rec(props.settings) ?? {}
  const layout = rec(s.layout)
  const spacing = rec(s.spacing)
  const style = rec(s.style)
  const advanced = rec(s.advanced)
  if (s.experiment !== undefined) return null

  const contentWidth = layout?.contentWidth ?? 'normal'
  const alignment = layout?.alignment ?? 'center'
  if (typeof contentWidth !== 'string' || !Object.hasOwn(WIDTH_CLASS, contentWidth)) return null
  if (typeof alignment !== 'string' || !Object.hasOwn(ALIGN_CLASS, alignment)) return null
  const gap = typeof layout?.gap === 'number' ? layout.gap : 0

  const top = legacyTop ?? defaults.padTop ?? 48
  const bottom = legacyBottom ?? defaults.padBottom ?? 48
  const pad = (fallback: number, v: unknown) => {
    const p = rec(v)
    const at = (k: string) => (typeof p?.[k] === 'number' ? (p[k] as number) : fallback)
    return { mobile: at('mobile'), tablet: at('tablet'), desktop: at('desktop') }
  }
  const pt = pad(top, spacing?.paddingTop)
  const pb = pad(bottom, spacing?.paddingBottom)

  const baseScheme = legacyScheme ?? defaults.scheme ?? 'scheme-1'
  const scheme =
    typeof style?.colorScheme === 'string' && SCHEME_ID.test(style.colorScheme)
      ? style.colorScheme
      : baseScheme
  if (style?.backgroundColor !== undefined && style.backgroundColor !== '') return null
  const bg = rec(style?.backgroundImage)
  if (bg?.url !== undefined && bg.url !== '') return null
  if ((style?.cornerRadius ?? 'none') !== 'none') return null
  if (typeof style?.border === 'boolean' && style.border) return null
  if ((style?.shadow ?? 'none') !== 'none') return null
  if (typeof advanced?.showOnMobile === 'boolean' && !advanced.showOnMobile) return null
  if (typeof advanced?.showOnDesktop === 'boolean' && !advanced.showOnDesktop) return null
  if ((advanced?.entranceAnimation ?? 'none') !== 'none') return null
  if (typeof advanced?.customCss === 'string' && advanced.customCss.trim() !== '') return null
  const anchor =
    typeof advanced?.anchorId === 'string' && ANCHOR_ID.test(advanced.anchorId)
      ? advanced.anchorId
      : ''

  const outer = ['section-frame', 'relative', scheme !== 'scheme-1' ? `color-${scheme}` : '']
    .filter(Boolean)
    .join(' ')
  const vars = `--section-pt-mobile:${pt.mobile}px;--section-pt-tablet:${pt.tablet}px;--section-pt-desktop:${pt.desktop}px;--section-pb-mobile:${pb.mobile}px;--section-pb-tablet:${pb.tablet}px;--section-pb-desktop:${pb.desktop}px`
  const content =
    contentWidth === 'full'
      ? `relative flex flex-col ${ALIGN_CLASS[alignment]}`
      : ['page-width relative flex flex-col', WIDTH_CLASS[contentWidth], ALIGN_CLASS[alignment]]
          .filter(Boolean)
          .join(' ')
  const gapStyle = gap ? ` style="gap:${gap * 0.25}rem"` : ''
  return {
    open: `<div class="${outer}" style="${vars}"${anchor ? ` id="${anchor}"` : ''} data-content-width="${contentWidth}"><div><div class="${content}"${gapStyle}>`,
    close: '</div></div></div>',
  }
}
