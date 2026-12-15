/**
 * Browser half of `bun run section-previews` (see ./run.ts): draws every section the Add panel
 * offers, each with its own default settings and the default theme, one under the other, so
 * the runner can photograph them, then each style a section offers when added
 * (`@commerce/blocks/section-presets`) as `<Type>--<style>`. Product, collection and blog
 * sections read the neutral stand-ins in ./demo-data. The Blocks theme's page sections (its
 * header and footer too) are filled exactly as the Add panel's live preview fills them
 * (`src/lib/section-samples.ts`: sample menus, brand, photos and a sample product), so the
 * picture matches what the live preview used to draw. `?mode=dark` draws the dark colours;
 * `?only=Blocks` draws only the types starting with those words.
 */
import {
  BLOCKS_PAGE_SECTIONS,
  BLOCKS_THEME_PACK,
  createBlocksConfig,
  SECTION_CATEGORIES,
  THEME_PACK_SECTIONS,
} from '@commerce/blocks/puck'
import { presetPictureKey, presetProps, presetsFor } from '@commerce/blocks/section-presets'
import { renderBlock } from '@commerce/blocks/slots'
import {
  blocksTokenVars,
  DEFAULT_BLOCKS_TOKENS,
  defaultTheme,
  GROUP_SECTIONS,
  themeRootAttrs,
  themeToCss,
} from '@commerce/core/theme'
import { type Data, resolveAllData } from '@puckeditor/core'
import { Component, type CSSProperties, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { sectionSamplesContent as words } from '../../src/data/section-samples'
import {
  sampleBlocksConfig,
  samplePreviewMetadata,
  withSampleBlocks,
  withSampleContent,
} from '../../src/lib/section-samples'
import { DEMO_ARTICLES, DEMO_COLLECTIONS, DEMO_PRODUCTS } from './demo-data'

declare global {
  interface Window {
    /** Set once every section has rendered: the types that drew something. */
    __previews?: string[]
  }
}

/** The page's own chrome, not sections merchants add (the Blocks header and footer are). */
const NOT_ADDABLE = new Set(['Header', 'Footer'])
/** Build-your-own containers and elements keep their drawn glyph: alone they are a blank strip. */
const GLYPH_ONLY = new Set(['layout', 'elements'])
const BLOCKS_PAGE = new Set<string>(BLOCKS_PAGE_SECTIONS)
/**
 * The Blocks pack's inner blocks (Heading, Menu, the kit's pieces …) go inside a section, never
 * on a page alone: no picture. Its page sections are drawn.
 */
const BLOCKS_INNER = new Set(
  (THEME_PACK_SECTIONS[BLOCKS_THEME_PACK] ?? []).filter((t) => !BLOCKS_PAGE.has(t)),
)

const only = new URLSearchParams(location.search).get('only') ?? ''

const TYPES = [
  ...new Set([
    ...Object.entries(SECTION_CATEGORIES).flatMap(([id, c]) =>
      GLYPH_ONLY.has(id) ? [] : ([...c.components] as string[]),
    ),
    ...Object.values(GROUP_SECTIONS).flat(),
  ]),
].filter((t) => !NOT_ADDABLE.has(t) && !BLOCKS_INNER.has(t) && t.startsWith(only))

const demoConfig = createBlocksConfig(async ({ limit }) => DEMO_PRODUCTS.slice(0, limit), {
  loadArticles: async ({ limit }) => DEMO_ARTICLES.slice(0, limit),
  loadCollections: async (handles) =>
    handles.length ? DEMO_COLLECTIONS.slice(0, handles.length) : DEMO_COLLECTIONS,
  loadProduct: async () => DEMO_PRODUCTS[0] ?? null,
})
/** The live preview's own config: sample menus, brand and catalogue (served by ./run.ts). */
const sampleConfig = sampleBlocksConfig(words, location.origin)

/**
 * The Blocks look a new Blocks theme starts with (`DEFAULT_BLOCKS_TOKENS`, an ink page) for the
 * dark pictures, and the same on a white page for the light ones, set on each Blocks section's
 * box: those sections read only these variables.
 */
const BLOCKS_LOOK = {
  dark: blocksTokenVars(DEFAULT_BLOCKS_TOKENS),
  light: blocksTokenVars({
    ...DEFAULT_BLOCKS_TOKENS,
    base: '#FFFFFF',
    accent: '#18181B',
    border: '#E4E4E7',
  }),
}

type Components = Record<string, { defaultProps?: Record<string, unknown> } | undefined>
const defaultsIn = (config: { components: unknown }) => (type: string) =>
  (config.components as Components)[type]?.defaultProps

type Entry = { name: string; type: string; props: Record<string, unknown> }

/**
 * Every picture to take: each type in its first style (its plain defaults, or the first tree a
 * Blocks section offers), then each of its other styles after it.
 */
function entriesFor(type: string, config: { components: unknown }): Entry[] {
  const blockDefaults = defaultsIn(config)
  const defaults = blockDefaults(type) ?? {}
  const [first, ...rest] = presetsFor(type)
  return [
    {
      name: type,
      type,
      props: first ? presetProps(type, first.id, defaults, blockDefaults) : defaults,
    },
    ...rest.map((p) => ({
      name: presetPictureKey(type, p.id),
      type,
      props: presetProps(type, p.id, defaults, blockDefaults),
    })),
  ]
}

/** Empty product and collection handles point at the stand-ins, so those sections show cards. */
function withDemoHandles(value: unknown, key = ''): unknown {
  if (Array.isArray(value)) return value.map((v) => withDemoHandles(v))
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, withDemoHandles(v, k)]))
  }
  if (typeof value === 'string' && /handle$/i.test(key) && !value) return 'demo-0'
  return value
}

/** One section failing to draw outside a store leaves only that section without a picture. */
class Guard extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() {
    return { failed: true }
  }
  render() {
    return this.state.failed ? null : this.props.children
  }
}

/** Words, a picture, an icon or a field: a section that drew more than an empty box. */
const drawsSomething = (el: HTMLElement): boolean =>
  el.innerText.trim() !== '' || el.querySelector('img, svg, input, video, iframe') !== null

async function resolve(
  config: typeof demoConfig,
  entries: Entry[],
  fill: (e: Entry) => object,
): Promise<Data['content']> {
  if (entries.length === 0) return []
  const data = (await resolveAllData(
    {
      root: { props: {} },
      content: entries.map((entry) => ({
        type: entry.type,
        props: { ...fill(entry), id: entry.name },
      })),
    } as Partial<Data>,
    config as never,
    {},
  )) as Data
  return data.content
}

async function main() {
  const dark = new URLSearchParams(location.search).get('mode') === 'dark'
  const style = document.createElement('style')
  style.textContent = themeToCss(defaultTheme)
  document.head.appendChild(style)
  const root = document.documentElement
  for (const [name, value] of Object.entries(themeRootAttrs(defaultTheme))) {
    root.setAttribute(name, value)
  }
  root.setAttribute('data-theme', dark ? 'dark' : 'light')

  const blocksTypes = TYPES.filter((t) => BLOCKS_PAGE.has(t))
  const otherTypes = TYPES.filter((t) => !BLOCKS_PAGE.has(t))
  const [others, blocks] = await Promise.all([
    resolve(
      demoConfig,
      otherTypes.flatMap((t) => entriesFor(t, demoConfig)),
      (e) => withDemoHandles(e.props) as object,
    ),
    resolve(
      sampleConfig,
      blocksTypes.flatMap((t) => entriesFor(t, sampleConfig)),
      (e) =>
        withSampleContent(
          withSampleBlocks(e.type, e.props, sampleConfig, words),
          words,
          location.origin,
          true,
        ),
    ),
  ])
  const plain = { isEditing: false, metadata: {} }
  const sampled = { isEditing: false, metadata: samplePreviewMetadata(words, location.origin) }
  const rows = [
    ...others.map((item) => ({ item, config: demoConfig, puck: plain, look: undefined })),
    ...blocks.map((item) => ({
      item,
      config: sampleConfig,
      puck: sampled,
      look: { ...BLOCKS_LOOK[dark ? 'dark' : 'light'], backgroundColor: 'var(--background)' },
    })),
  ]

  const host = document.getElementById('previews')
  if (!host) return
  createRoot(host).render(
    rows.map(({ item, config, puck, look }) => (
      <section
        key={String(item.props.id)}
        data-preview={String(item.props.id)}
        className="flow-root bg-bg"
        style={look as CSSProperties | undefined}
      >
        <Guard>{renderBlock(item as never, config.components as never, puck)}</Guard>
      </section>
    )),
  )
  await new Promise((r) => setTimeout(r, 1500))
  await document.fonts.ready
  window.__previews = [...document.querySelectorAll<HTMLElement>('[data-preview]')]
    .filter((el) => el.offsetHeight > 8 && drawsSomething(el))
    .map((el) => el.dataset.preview ?? '')
}

void main()
