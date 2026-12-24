/**
 * Renders a Liquid corpus with the real TypeScript theme engine (`createThemeEngine` from
 * packages/core, no Next) and writes what the Rust runner needs:
 *   <out>/<name>.cases.json     the corpus (templates, contexts, snippets)
 *   <out>/<name>.expected.json  [{ id, ok, html } | { id, ok: false, error }]
 *
 *   TZ=UTC bun apps/storefront-rs/tools/liquid_parity/render.ts generic <out-dir>
 *   TZ=UTC bun apps/storefront-rs/tools/liquid_parity/render.ts theme <theme-dump.json> <out-dir>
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

function renderCorpus(corpus: Corpus) {
  const engines = new Map<string, ReturnType<typeof createThemeEngine>>()
  const engineFor = (extra: Record<string, string> | undefined) => {
    const key = extra ? JSON.stringify(extra) : ''
    let engine = engines.get(key)
    if (!engine) {
      const snippets = new Map(Object.entries({ ...corpus.partials, ...(extra ?? {}) }))
      engine = createThemeEngine(snippets)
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
} else if (kind === 'theme' && a) {
  corpus = themeCorpus(JSON.parse(readFileSync(a, 'utf8')))
  out = b ?? '.'
} else {
  console.error('usage: render.ts generic <out> | render.ts theme <dump.json> <out>')
  process.exit(2)
}
mkdirSync(out, { recursive: true })
const results = renderCorpus(corpus)
writeFileSync(join(out, `${corpus.name}.cases.json`), JSON.stringify(corpus))
writeFileSync(join(out, `${corpus.name}.expected.json`), JSON.stringify(results))
const ok = results.filter((r) => r.ok).length
console.log(`${corpus.name}: ${results.length} cases rendered by TS (${ok} ok, ${results.length - ok} errors) -> ${out}`)
