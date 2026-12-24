/**
 * Renders a Liquid corpus with the real TypeScript theme engine (`createThemeEngine` from
 * packages/core, no Next) and writes what the Rust runner needs:
 *   <out>/<name>.cases.json     the corpus (templates, contexts, snippets)
 *   <out>/<name>.expected.json  [{ id, ok, html } | { id, ok: false, error }]
 *
 *   TZ=UTC bun apps/storefront-rs/tools/liquid_parity/render.ts generic <out-dir>
 *   TZ=UTC bun apps/storefront-rs/tools/liquid_parity/render.ts theme <theme-dump.json> <out-dir>
 *   TZ=UTC bun apps/storefront-rs/tools/liquid_parity/render.ts theme-core <theme-dump.json> <out-dir>
 *
 * `theme-core` renders the theme with the Shopify filters and tags the Rust engine still stubs
 * stubbed the same way on the TS side (filters pass their input through, block tags render
 * their body, the rest nothing), so every file checks the engine core on real theme code.
 *
 * Renders like `renderBounded` (same engine options, `_rt` runtime in globals) minus the
 * page-level `honestSrcsets` pass, which belongs to the section renderer, not the engine.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createThemeEngine } from '../../../../packages/core/src/theme-import/engine'
import { genericCorpus } from './generic-cases'
import { type Corpus, themeCorpus } from './theme-cases'

process.env.TZ = 'UTC'

/** The `_rt` the Shopify filters read. Plain and fixed, so outputs do not change run to run. */
function fakeRuntime(locale: Record<string, unknown>) {
  return {
    assetUrl: (file: string) => `/assets/${file}`,
    assetText: () => null,
    locale,
    currency: 'INR',
    moneyFormat: '₹{{amount}}',
    fonts: new Map(),
    nonce: '',
    shopifyHost: null,
  }
}

/** Same list as `src/liquid/filters/stubs.rs` (SHOPIFY_FILTERS) and `tags/stubs.rs`. */
const STUB_FILTERS = [
  't', 'translate', 'asset_url', 'asset_img_url', 'inline_asset_content', 'file_url', 'file_img_url',
  'global_asset_url', 'shopify_asset_url', 'stylesheet_tag', 'script_tag', 'preload_tag',
  'image_url', 'img_url', 'product_img_url', 'collection_img_url', 'article_img_url', 'image_tag', 'img_tag',
  'placeholder_svg_tag', 'video_tag', 'external_video_url', 'external_video_tag', 'media_tag', 'model_viewer_tag',
  'money', 'money_with_currency', 'money_without_currency', 'money_without_trailing_zeros',
  'default_errors', 'structured_data', 'payment_button', 'payment_terms', 'login_button', 'metafield_tag',
  'metafield_text', 'customer_login_link', 'customer_logout_link', 'customer_register_link',
  'payment_type_svg_tag', 'payment_type_img_url',
  'handle', 'handleize', 'camelize', 'pluralize', 'highlight', 'url_param_escape', 'url_escape',
  'weight_with_unit', 'unit_price_with_measurement', 'link_to', 'url_for_type', 'url_for_vendor',
  'link_to_type', 'link_to_vendor', 'link_to_tag', 'within', 'sort_by', 'time_tag', 'format_address',
  'font_face', 'font_url', 'font_modify', 'color_to_rgb', 'color_to_hex', 'color_to_hsl', 'color_lighten',
  'color_darken', 'color_saturate', 'color_desaturate', 'color_brightness', 'color_extract', 'color_modify',
  'color_mix', 'color_contrast', 'color_difference', 'brightness_difference',
]
const STUB_BLOCK_TAGS = ['form', 'paginate']
const STUB_INLINE_TAGS = ['section', 'sections', 'content_for']

function stubShopify(engine: ReturnType<typeof createThemeEngine>) {
  for (const name of STUB_FILTERS) engine.registerFilter(name, (v: unknown) => v)
  for (const name of STUB_BLOCK_TAGS) {
    engine.registerTag(name, {
      parse(this: any, token: any, remain: any[]) {
        this.tpls = []
        const stream = this.liquid.parser
          .parseStream(remain)
          .on(`tag:end${name}`, () => stream.stop())
          .on('template', (t: unknown) => this.tpls.push(t))
          .on('end', () => {
            throw new Error(`tag ${token.getText()} not closed`)
          })
        stream.start()
      },
      *render(this: any, ctx: any, emitter: any) {
        yield this.liquid.renderer.renderTemplates(this.tpls, ctx, emitter)
      },
    })
  }
  for (const name of STUB_INLINE_TAGS) engine.registerTag(name, { parse() {}, render() {} })
}

function renderCorpus(corpus: Corpus, stubbed = false) {
  const engines = new Map<string, ReturnType<typeof createThemeEngine>>()
  const engineFor = (extra: Record<string, string> | undefined) => {
    const key = extra ? JSON.stringify(extra) : ''
    let engine = engines.get(key)
    if (!engine) {
      const snippets = new Map(Object.entries({ ...corpus.partials, ...(extra ?? {}) }))
      engine = createThemeEngine(snippets)
      if (stubbed) stubShopify(engine)
      engines.set(key, engine)
    }
    return engine
  }
  return corpus.cases.map((c) => {
    try {
      const engine = engineFor(c.partials)
      const tpl = engine.parse(c.template)
      const globals = { ...(corpus.globals ?? {}), ...(c.globals ?? {}) }
      const html = engine.renderSync(tpl, structuredClone(c.env ?? {}), {
        globals: { ...globals, _rt: fakeRuntime(corpus.locale ?? {}) },
      }) as string
      return { id: c.id, ok: true, html }
    } catch (err) {
      return { id: c.id, ok: false, error: String((err as Error)?.message ?? err).split('\n')[0] }
    }
  })
}

const [kind, a, b] = process.argv.slice(2)
let corpus: Corpus
let out: string
if (kind === 'generic') {
  corpus = genericCorpus
  out = a ?? '.'
} else if ((kind === 'theme' || kind === 'theme-core') && a) {
  corpus = themeCorpus(JSON.parse(readFileSync(a, 'utf8')))
  if (kind === 'theme-core') corpus = { ...corpus, name: 'theme-core' }
  out = b ?? '.'
} else {
  console.error('usage: render.ts generic <out> | render.ts theme|theme-core <dump.json> <out>')
  process.exit(2)
}
mkdirSync(out, { recursive: true })
const results = renderCorpus(corpus, kind === 'theme-core')
writeFileSync(join(out, `${corpus.name}.cases.json`), JSON.stringify(corpus))
writeFileSync(join(out, `${corpus.name}.expected.json`), JSON.stringify(results))
const ok = results.filter((r) => r.ok).length
console.log(`${corpus.name}: ${results.length} cases rendered by TS (${ok} ok, ${results.length - ok} errors) -> ${out}`)
