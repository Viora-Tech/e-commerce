/**
 * Builds a parity corpus from a theme dump (`dump-theme.sh`: [{ path, body }]): every section,
 * snippet, theme block and layout file, each rendered with one fixed fake context. Section
 * settings are their schema defaults; blocks come from the first preset. Values are plain JSON
 * (no drops), so both engines read exactly the same data.
 */

export type Case = {
  id: string
  template: string
  env?: Record<string, unknown>
  globals?: Record<string, unknown>
  partials?: Record<string, string>
}

export type Corpus = {
  name: string
  partials: Record<string, string>
  globals?: Record<string, unknown>
  locale?: Record<string, unknown>
  cases: Case[]
}

type Setting = { id?: string; type?: string; default?: unknown }
type Schema = {
  settings?: Setting[]
  blocks?: { type: string; settings?: Setting[] }[]
  presets?: { blocks?: unknown }[]
}

const SCHEMA = /{%-?\s*schema\s*-?%}([\s\S]*?){%-?\s*endschema\s*-?%}/

function schemaOf(source: string): Schema | null {
  const m = SCHEMA.exec(source)
  if (!m?.[1]) return null
  try {
    return JSON.parse(m[1]) as Schema
  } catch {
    return null
  }
}

function defaults(settings: Setting[] | undefined): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const s of settings ?? []) if (s.id && s.default !== undefined) out[s.id] = s.default
  return out
}

function presetBlocks(schema: Schema | null): Record<string, unknown>[] {
  const raw = schema?.presets?.[0]?.blocks
  const list: { type?: string; settings?: Record<string, unknown> }[] = Array.isArray(raw)
    ? raw
    : raw && typeof raw === 'object'
      ? Object.values(raw as Record<string, never>)
      : []
  return list.map((b, i) => {
    const local = schema?.blocks?.find((s) => s.type === b.type)
    return {
      id: `block-${i + 1}`,
      type: b.type ?? 'text',
      settings: { ...defaults(local?.settings), ...(b.settings ?? {}) },
      shopify_attributes: `data-block-id="block-${i + 1}"`,
      static: false,
      disabled: false,
      blocks: [],
    }
  })
}

function parseLoose(body: string | undefined): Record<string, unknown> {
  if (!body) return {}
  try {
    return JSON.parse(body.replace(/^\s*\/\*[\s\S]*?\*\//, ''))
  } catch {
    return {}
  }
}

const image = (n: number) => ({
  src: `/files/product-${n}.jpg`,
  url: `/files/product-${n}.jpg`,
  alt: `Product image ${n}`,
  width: 1200,
  height: 1200,
  aspect_ratio: 1,
  id: 900 + n,
  media_type: 'image',
  position: n,
})

const variant = (id: number, title: string, price: number, available: boolean) => ({
  id,
  title,
  price,
  compare_at_price: 299900,
  available,
  option1: title,
  option2: null,
  option3: null,
  options: [title],
  inventory_quantity: available ? 5 : 0,
  inventory_management: 'shopify',
  sku: `SKU-${id}`,
  url: `/products/test-mouse?variant=${id}`,
  featured_image: image(1),
  requires_shipping: true,
  weight: 80,
})

export const fakeProduct = (() => {
  const v1 = variant(11, 'Black', 249900, true)
  const v2 = variant(12, 'White', 259900, false)
  return {
    id: 1,
    title: 'Test Mouse',
    handle: 'test-mouse',
    url: '/products/test-mouse',
    vendor: 'Waimers',
    type: 'Mouse',
    price: 249900,
    price_min: 249900,
    price_max: 259900,
    price_varies: true,
    compare_at_price: 299900,
    compare_at_price_max: 299900,
    available: true,
    tags: ['new', 'wireless'],
    description: '<p>A light, fast mouse.</p>',
    content: '<p>A light, fast mouse.</p>',
    featured_image: image(1),
    featured_media: image(1),
    images: [image(1), image(2)],
    media: [image(1), image(2)],
    variants: [v1, v2],
    options: ['Color'],
    options_with_values: [{ name: 'Color', position: 1, values: ['Black', 'White'], selected_value: 'Black' }],
    selected_or_first_available_variant: v1,
    first_available_variant: v1,
    selected_variant: null,
    has_only_default_variant: false,
    metafields: {},
    collections: [],
  }
})()

export const fakeCollection = {
  id: 5,
  title: 'Mice',
  handle: 'mice',
  url: '/collections/mice',
  description: '<p>All mice.</p>',
  image: image(3),
  featured_image: image(3),
  products: [fakeProduct],
  products_count: 1,
  all_products_count: 1,
  filters: [],
  sort_options: [{ value: 'manual', name: 'Featured' }],
  sort_by: 'manual',
  default_sort_by: 'manual',
}

export function themeCorpus(files: { path: string; body: string }[]): Corpus {
  const byPath = new Map(files.map((f) => [f.path, f.body]))
  const partials: Record<string, string> = {}
  for (const f of files) {
    const m = /^snippets\/(.+)\.liquid$/.exec(f.path)
    if (m?.[1]) partials[m[1]] = f.body
  }
  const data = parseLoose(byPath.get('config/settings_data.json')) as {
    current?: unknown
    presets?: Record<string, unknown>
  }
  const settings =
    typeof data.current === 'string' ? (data.presets?.[data.current] ?? {}) : (data.current ?? {})
  const locale = parseLoose(byPath.get('locales/en.default.json'))
  const globals = {
    settings,
    shop: {
      name: 'Waimers',
      url: 'https://www.waimers.in',
      secure_url: 'https://www.waimers.in',
      domain: 'www.waimers.in',
      currency: 'INR',
      money_format: '₹{{amount}}',
      locale: 'en',
      enabled_payment_types: ['visa', 'master'],
      brand: { logo: null },
    },
    request: { page_type: 'index', locale: { iso_code: 'en' }, design_mode: false, path: '/', host: 'www.waimers.in' },
    routes: {
      root_url: '/',
      cart_url: '/cart',
      cart_add_url: '/cart/add',
      search_url: '/search',
      account_url: '/account',
      account_login_url: '/account/login',
      collections_url: '/collections',
      all_products_collection_url: '/collections/all',
      predictive_search_url: '/search/suggest',
    },
    localization: {
      language: { iso_code: 'en', name: 'English' },
      country: { iso_code: 'IN', name: 'India', currency: { iso_code: 'INR', symbol: '₹' } },
      available_languages: [],
      available_countries: [],
    },
    cart: { item_count: 0, items: [], total_price: 0, items_subtotal_price: 0, note: '', attributes: {} },
    customer: null,
    template: { name: 'index', suffix: null, directory: null },
    page_title: 'Waimers',
    canonical_url: 'https://www.waimers.in/',
    content_for_header: '',
    product: fakeProduct,
    collection: fakeCollection,
    linklists: {},
    collections: { mice: fakeCollection },
    all_products: {},
    pages: {},
    blogs: {},
  }
  const cases: Case[] = []
  for (const f of files) {
    const kind = f.path.split('/')[0]
    if (!f.path.endsWith('.liquid')) continue
    const schema = schemaOf(f.body)
    const blocks = presetBlocks(schema)
    const section = {
      id: 'template--test__main',
      index: 1,
      index0: 0,
      location: 'template',
      settings: defaults(schema?.settings),
      blocks,
    }
    if (kind === 'sections') cases.push({ id: f.path, template: f.body, env: { section } })
    else if (kind === 'blocks')
      cases.push({
        id: f.path,
        template: f.body,
        env: {
          section,
          block: { id: 'block-1', type: f.path.slice(7, -7), settings: defaults(schema?.settings), shopify_attributes: '' },
        },
      })
    else if (kind === 'snippets')
      cases.push({
        id: f.path,
        template: f.body,
        env: { section, block: blocks[0] ?? null, card_product: fakeProduct, product_card_product: fakeProduct },
      })
    else if (kind === 'layout') cases.push({ id: f.path, template: f.body, env: {} })
  }
  return { name: 'theme', partials, globals, locale, cases }
}
