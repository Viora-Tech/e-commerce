/**
 * The builder every Waimers section converter uses: `n(type, props, children)` makes one Puck
 * node with the block's own defaults (from the real config), the given props on top, a stable id
 * (`<type>-wm-<section>-<n>`, so a re-run rewrites the same ids) and its children in `content`.
 */
import { createBlocksConfig } from '@commerce/blocks/puck'

export type Node = { type: string; props: { id: string } & Record<string, unknown> }
export type LiquidBlock = { id: string; type: string; settings: Record<string, unknown> }
export type LiquidProps = Record<string, unknown> & { blocks?: LiquidBlock[] }

const components = createBlocksConfig(async () => [], {}).components as Record<
  string,
  { defaultProps?: Record<string, unknown> } | undefined
>

/** A block type's default settings, from the real config. */
export const blockDefaults = (type: string) => components[type]?.defaultProps

export type Ctx = {
  /** One node: defaults, then `props`; `children` fill its `content` slot. */
  n: (type: string, props?: Record<string, unknown>, children?: Node[]) => Node
  /** A string from the theme's `locales/en.default.json` by dotted key. */
  t: (key: string) => string
  /** A colour scheme's colours from the theme settings (`background`, `text`, `text_muted`, `button` …). */
  colours: (scheme: string) => Record<string, string>
  /** A theme setting (`settings.social_discord`, `settings.logo` …), as the theme holds it. */
  setting: (key: string) => unknown
  /** The address of one of the theme's own files (`assets/social-post-1.jpg`), by file name. */
  asset: (name: string) => string
}

export type ThemeFiles = {
  locale: Record<string, unknown>
  schemes: Record<string, Record<string, string>>
  settings: Record<string, unknown>
  themeId: string
}

export function makeCtx(section: string, { locale, schemes, settings, themeId }: ThemeFiles): Ctx {
  let count = 0
  const n: Ctx['n'] = (type, props = {}, children) => {
    const defaults = components[type]?.defaultProps
    if (!defaults) throw new Error(`convert: no block "${type}"`)
    count += 1
    return {
      type,
      props: {
        ...structuredClone(defaults),
        ...props,
        ...(children ? { content: children } : {}),
        id: `${type}-wm-${section}-${count}`,
      },
    }
  }
  const t: Ctx['t'] = (key) => {
    const value = key
      .split('.')
      .reduce<unknown>((o, k) => (o as Record<string, unknown>)?.[k], locale)
    return typeof value === 'string' ? value : ''
  }
  const colours: Ctx['colours'] = (id) => schemes[id] ?? schemes['scheme-1'] ?? {}
  const setting: Ctx['setting'] = (key) => settings[key]
  const asset: Ctx['asset'] = (name) => `/theme-assets/${themeId}/${encodeURIComponent(name)}`
  return { n, t, colours, setting, asset }
}

/** Plain text safe inside rich text. */
export const safeText = (text: string) =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

/** Plain text as a rich-text body (escaped, one paragraph). */
export const para = (text: string) => `<p>${safeText(text)}</p>`

/** A Liquid range value in px as a number (Blocks spacing is px numbers drawn as rem). */
export const px = (v: unknown, fallback = 0) => (typeof v === 'number' ? v : fallback)

/** The one colour scheme that stays itself; live draws every other one as the plain page. */
const PURPLE = 'scheme-4'
/** The section's colour scheme: Purple, or blank for the page's own light and dark. */
export const scheme = (p: LiquidProps) => (p.color_scheme === PURPLE ? PURPLE : '')

/** Space above or below a section: live draws one and a half times what its setting says. */
export const space = (v: unknown, fallback = 0) => Math.round(px(v, fallback) * 1.5)

/** A section's title: big, tight, as typed. */
export const title = ({ n }: Ctx, text: string, props: Record<string, unknown> = {}) =>
  n('BlocksHeading', { text, size: 'h2', look: 'tight', ...props })

/** The small line over a title, in the accent colour. */
export const kicker = ({ n }: Ctx, text: string, props: Record<string, unknown> = {}) =>
  n('BlocksText', { body: para(text), look: 'kicker', tone: 'accent', ...props })

/** A button: raised for what the section asks for, quiet for the way to the rest. */
export const button = (
  { n }: Ctx,
  variant: 'raised' | 'quiet' | 'clear',
  props: { label: string; href: string } & Record<string, unknown>,
) => n('BlocksButton', { variant, phoneFull: true, ...props })

/**
 * A large rounded panel that stops a little short of both sides of the window, for a section that
 * is otherwise full width.
 */
export const insetPanel = ({ n }: Ctx, props: Record<string, unknown>, children: Node[]) =>
  n(
    'BlocksGroup',
    {
      _name: 'Inset',
      mobileWidth: 'fill',
      padding: { top: 0, bottom: 0, left: 12, right: 12 },
      phonePadding: 8,
    },
    [n('BlocksGroup', { surface: 'panel', mobileWidth: 'fill', ...props }, children)],
  )
