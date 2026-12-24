/**
 * Parity corpus on REAL page data: the store's own theme sections (product template, collection
 * template, header and footer groups) and a few probe sections that walk the resource drops,
 * rendered by the real TypeScript path (`createPageContext` over `storeLiquidData` with its real
 * drops, `renderLiquidSection`, `renderThemeCards`) for 10 product pages, every collection page
 * and the home page. Local database only, read-only (every page runs in a rolled-back
 * transaction).
 *
 *   DATABASE_URL=postgres://app:app@localhost:5432/commerce \
 *     TZ=UTC bun apps/storefront-rs/tools/liquid_parity/real-data.ts <out-dir> [--store <id> --theme <id>]
 *
 * (Run from a folder without a `.env`: Bun loads one.) Writes `<out>/real.theme.json`
 * ({ storeId, themeId, host, moneyFormat, paymentTypes, files, assets, settings,
 * importedFiles, cases: [{ id, kind, template, path, input, expected }] }). The Rust side is
 * `liquid::theme::parity_real` (LIQUID_PARITY_DIR=<out> cargo test --release parity_real --
 * --nocapture), which builds the same pages with the Rust page data and its lazy drops.
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { sql } from '../../../../packages/core/node_modules/drizzle-orm'
import { createDb, withStore } from '../../../../packages/db/src/index'
import { buildThemeBundle, type ThemeBundle } from '../../../../packages/core/src/theme-import/bundle'
import { shopifySectionId } from '../../../../packages/core/src/theme-import/fields'
import { createPageContext, storeLiquidData } from '../../../../packages/core/src/theme-import/index'
import { renderLiquidSection, renderThemeCards } from '../../../../packages/core/src/theme-import/render'
import { reviewsLiquidSource } from '../../../../packages/plugin-reviews/src/liquid'

process.env.TZ = 'UTC'

const arg = (name: string, fallback = '') => {
  const i = process.argv.indexOf(`--${name}`)
  return i > 0 ? (process.argv[i + 1] ?? fallback) : fallback
}
const outDir = process.argv[2]
if (!outDir || outDir.startsWith('--')) throw new Error('usage: real-data.ts <out-dir>')
const url = process.env.DATABASE_URL
if (!url || !/@(localhost|127\.0\.0\.1)(:\d+)?\//.test(url)) {
  console.error('DATABASE_URL must point at the local database')
  process.exit(1)
}
const storeId = arg('store', '01a291d0-7db4-7741-8351-91fff6736828')
const themeId = arg('theme', '01a291d7-b94e-7090-826b-1c0dda70adfd')
const host = 'localhost:3100'
const origin = `http://${host}`
const PAYMENT_TYPES = ['upi', 'visa', 'master', 'rupay', 'american_express']
const PRODUCT_PAGES = 10

const db = createDb(url, { max: 2 })

class Rollback extends Error {
  constructor(readonly value: unknown) {
    super('rollback')
  }
}
async function readOnly<T>(fn: (tx: any) => Promise<T>): Promise<T> {
  try {
    await withStore(db, storeId, async (tx) => {
      throw new Rollback(await fn(tx))
    })
  } catch (e) {
    if (e instanceof Rollback) return e.value as T
    throw e
  }
  throw new Error('unreachable')
}

const col = (rows: any[]) => rows.map((r) => Object.values(r)[0] as string)

/** A Shopify template's blocks (`blocks` + `block_order`) as `LiquidBlockItem`s. */
function blocksOf(raw: any): unknown[] {
  const blocks = raw?.blocks ?? {}
  const order: string[] = raw?.block_order ?? Object.keys(blocks)
  return order
    .filter((id) => blocks[id])
    .map((id) => ({
      id,
      type: blocks[id].type ?? '',
      settings: blocks[id].settings ?? {},
      disabled: blocks[id].disabled === true,
      static: blocks[id].static === true,
      blocks: blocksOf(blocks[id]),
    }))
}

/** A template or group JSON's sections, in order, as section inputs. */
function sectionsOf(json: string | undefined, location: string): any[] {
  if (!json) return []
  const t = JSON.parse(json.replace(/^\s*\/\*[\s\S]*?\*\//, ''))
  const order: string[] = t.order ?? Object.keys(t.sections ?? {})
  return order
    .filter((k) => t.sections?.[k] && !t.sections[k].disabled)
    .map((k, index) => ({
      id: shopifySectionId(k, location),
      type: t.sections[k].type,
      settings: t.sections[k].settings ?? {},
      blocks: blocksOf(t.sections[k]),
      location,
      index,
    }))
}

async function main() {
  const theme = await readOnly(async (tx) => {
    const files = (await tx.execute(
      sql`select path, body, encoding, checksum from theme_file where theme_id = ${themeId} order by path`,
    )) as { path: string; body: string; encoding: string; checksum: string }[]
    const [rec] = await tx.execute(sql`select settings from theme_import where theme_id = ${themeId}`)
    const [s] = await tx.execute(sql`select money_format from store where id = ${storeId}`)
    return { files, settings: (rec?.settings ?? {}) as Record<string, unknown>, moneyFormat: (s?.money_format as string | null) ?? null }
  })
  const handles = await readOnly(async (tx) => ({
    products: col(await tx.execute(sql`select handle from product where status = 'active' order by handle`)),
    collections: col(await tx.execute(sql`select handle from collection where status = 'active' order by handle`)),
    menus: col(await tx.execute(sql`select handle from navigation_menu order by handle`)),
    pages: col(await tx.execute(sql`select handle from page order by handle`)),
    blogs: col(await tx.execute(sql`select handle from blog order by handle`)),
    types: col(await tx.execute(sql`select type from metaobject_definition order by type`)),
  }))
  const step = Math.max(1, Math.floor(handles.products.length / PRODUCT_PAGES))
  const productPages = handles.products.filter((_, i) => i % step === 0).slice(0, PRODUCT_PAGES)

  const q = (s: string) => `'${s.replace(/'/g, '')}'`
  const probes: Record<string, string> = {
    'sections/_probe-product.liquid': `{{ product.title }}|{{ product }}|{{ product.id }}|{{ product.price }}/{{ product.price_min }}/{{ product.price_max }}|{{ product.price_varies }}|{{ product.compare_at_price | json }}|{{ product.available }}|{{ product.featured_image | image_url: width: 300 }}|{{ product.images.size }}/{{ product.media.size }}|{% if product.featured_image == product.images.first %}same-image{% endif %}|{% if product.selected_or_first_available_variant == product.first_available_variant %}same-variant{% endif %}
{% for v in product.variants %}{% if v == product.selected_or_first_available_variant %}*{% endif %}{{ v.id }}:{{ v.title }}:{{ v.price | money }}:{{ v.available }}:{{ v.url }}:{{ v.featured_image.src }}:{{ v.option1 }}/{{ v.option2 }}:{{ v.inventory_policy }}:{{ v.metafields.custom.x }},{% endfor %}
{{ product.variants | json }}
{{ product.options_with_values | json }}|{{ product.options_by_name | json }}|{{ product.options | join: '/' }}
{% for c in product.collections %}{{ c.handle }}:{{ c.title }}:{{ c.all_products_count }},{% endfor %}|{{ product.collections.size }}
{{ product.tags | join: ',' }}|{{ product | json }}|{{ product.created_at | date: '%Y-%m-%d' }}|{{ product.selling_plan_groups | json }}|{{ product.has_only_default_variant }}|{{ product.size }}|{{ product.type }}|{{ product.vendor }}
{%- for ns in (1..1) -%}{{ product.metafields.custom }}|{{ product.metafields.reviews.rating.value }}|{{ product.metafields.reviews.rating_count }}{%- endfor -%}
{{ product.collections.first.products.size }}|{{ product.collections.first.products.first.title }}`,
    'sections/_probe-collection.liquid': `{{ collection.title }}|{{ collection }}|{{ collection.id }}|{{ collection.products_count }}/{{ collection.all_products_count }}|{{ collection.sort_by }}|{{ collection.default_sort_by }}|{{ collection.featured_image | image_url: width: 200 }}|{{ collection.image.src }}
{% for p in collection.products limit: 6 %}{{ p.handle }}:{{ p.price | money }}:{{ p.featured_image.alt }}:{{ p.selected_or_first_available_variant.id }},{% endfor %}|{{ collection.products.size }}
{{ collection.all_tags | join: ',' }}|{{ collection.all_types | join: ',' }}|{{ collection.all_vendors | join: ',' }}
{{ collection.filters | json }}
{% paginate collection.products by 4 %}{{ paginate.pages }}:{% for p in collection.products %}{{ p.title }},{% endfor %}{% endpaginate %}
{{ collections.size }}|{% for c in collections %}{{ c.handle }}={{ c.products_count }},{% endfor %}|{{ collections[collection.handle].title }}|{% if collections[collection.handle] == collection %}eq{% endif %}|{{ collection.metafields.custom.x }}`,
    'sections/_probe-globals.liquid': [
      ...handles.menus.map(
        (h) =>
          `{% assign m = linklists[${q(h)}] %}{{ m }}:{{ m.title }}:{{ m.levels }}:{{ m.links.size }}[{% for l in m.links %}{{ l.title }}>{{ l.url }}>{{ l.handle }}>{{ l.levels }}>{{ l.type }}>{{ l.object }}>{{ l.object.title }}>{{ l.object.featured_image.src }}({% for c in l.links %}{{ c.title }}:{{ c.object.handle }}:{{ c.links.size }},{% endfor %}){% endfor %}]`,
      ),
      ...handles.pages.map((h) => `{{ pages[${q(h)}].title }}:{{ pages[${q(h)}].url }}:{{ pages[${q(h)}].content | size }}`),
      ...handles.blogs.map(
        (h) =>
          `{% assign b = blogs[${q(h)}] %}{{ b.title }}:{{ b.articles_count }}:{{ b.all_tags | join: ',' }}{% for a in b.articles limit: 3 %}[{{ a.title }}|{{ a.url }}|{{ a.published_at | date: '%Y' }}|{{ a.image.src }}|{{ a.excerpt_or_content | size }}]{% endfor %}`,
      ),
      ...handles.types.map((t) => `{{ metaobjects[${q(t)}].values_count }}:{% for e in metaobjects[${q(t)}].values limit: 3 %}{{ e }}/{{ e.system.handle }},{% endfor %}`),
      ...handles.products.slice(0, 5).map((h) => `{{ all_products[${q(h)}].title }}:{{ all_products[${q(h)}].variants.size }}`),
      `{{ all_products['no-such-product'] | json }}|{{ shop.metafields.judgeme.all_reviews_count.value }}|{{ shop.metafields.custom.x }}|{{ search.performed }}|{{ search.results.size }}`,
    ].join('\n'),
  }

  const textFiles = new Map<string, string>()
  const assetChecksums = new Map<string, string>()
  for (const f of theme.files) {
    if (f.encoding === 'utf8') textFiles.set(f.path, f.body)
    if (f.path.startsWith('assets/')) assetChecksums.set(f.path.slice('assets/'.length), f.checksum)
  }
  for (const [k, v] of Object.entries(probes)) textFiles.set(k, v)
  const bundle: ThemeBundle = buildThemeBundle({
    themeId,
    version: 'real-data-parity',
    textFiles,
    assetChecksums,
    settings: theme.settings,
  })

  const probe = (type: string) => ({ id: type, type, settings: {}, blocks: [], location: 'template', index: 0 })
  type Page = { name: string; template: string; path: string; sections: any[]; cards?: string }
  const pages: Page[] = []
  for (const h of productPages)
    pages.push({
      name: `product/${h}`,
      template: 'product',
      path: `/products/${h}`,
      sections: [...sectionsOf(textFiles.get('templates/product.json'), 'template'), probe('_probe-product')],
    })
  for (const h of [...handles.collections, 'all'])
    pages.push({
      name: `collection/${h}`,
      template: 'collection',
      path: `/collections/${h}`,
      sections: [...sectionsOf(textFiles.get('templates/collection.json'), 'template'), probe('_probe-collection')],
      cards: h,
    })
  pages.push({
    name: 'home',
    template: 'index',
    path: '/',
    sections: [
      ...sectionsOf(textFiles.get('sections/header-group.json'), 'header-group'),
      ...sectionsOf(textFiles.get('sections/footer-group.json'), 'footer-group'),
      probe('_probe-globals'),
    ],
  })

  let importedFiles: Record<string, string> | null = null
  const cases: unknown[] = []
  for (const page of pages) {
    await readOnly(async (tx) => {
      const data = await storeLiquidData(tx, {
        storeId,
        host,
        origin,
        cart: async () => ({ itemCount: 0, totalPrice: 0, items: [] }),
        customer: null,
        reviews: await reviewsLiquidSource(tx, storeId),
        pricing: null,
      })
      if (importedFiles === null && bundle.usesFileUrl && data.importedFiles) {
        importedFiles = Object.fromEntries(await data.importedFiles())
      }
      const ctx = await createPageContext({
        bundle,
        data,
        request: {
          template: page.template,
          path: page.path,
          host,
          origin,
          marketPrefix: '',
          designMode: false,
          postedForm: null,
          listing: {},
          formsAvailable: true,
          nonce: '',
          experiments: {},
          market: undefined,
        },
        assetBase: `/theme-assets/${themeId}`,
        shopifyHost: null,
        moneyFormat: theme.moneyFormat,
        paymentTypes: PAYMENT_TYPES,
      } as never)
      for (const s of page.sections) {
        const errors: string[] = []
        const html = await renderLiquidSection(ctx, s, (e) => errors.push(String(e)))
        cases.push({ id: `${page.name} ${s.id}`, kind: 'section', template: page.template, path: page.path, input: s, expected: html, errors })
      }
      if (page.cards) {
        // The first 8 products of the collection, by the theme's own card.
        const list = (await tx.execute(sql`select p.handle from product p
          where p.status = 'active' order by p.handle limit 8`)) as { handle: string }[]
        const cardHandles = list.map((r) => r.handle)
        const cards = await renderThemeCards(ctx, { handles: cardHandles })
        cases.push({ id: `${page.name} cards`, kind: 'cards', template: page.template, path: page.path, input: { handles: cardHandles }, expected: cards })
      }
    })
  }

  mkdirSync(outDir, { recursive: true })
  const file = join(outDir, 'real.theme.json')
  writeFileSync(
    file,
    JSON.stringify({
      storeId,
      themeId,
      host,
      moneyFormat: theme.moneyFormat,
      paymentTypes: PAYMENT_TYPES,
      files: Object.fromEntries(textFiles),
      assets: Object.fromEntries(assetChecksums),
      settings: theme.settings,
      importedFiles,
      cases,
    }),
  )
  console.log(`${cases.length} cases on ${pages.length} pages → ${file}`)
  process.exit(0)
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
