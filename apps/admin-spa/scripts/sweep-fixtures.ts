/**
 * Test records for the full route sweep, in the LOCAL database only (docker `main-postgres-1`):
 * one row for each `$id` page whose list is empty on a fresh copy, all with fixed ids starting
 * `eeeeeeee-0000-4000-8000-`, removed again after the sweep (and before it, in case an earlier
 * run stopped half way). Pages whose records already exist locally are looked up instead.
 */
import { spawnSync } from 'node:child_process'

const CONTAINER = 'main-postgres-1'
const id = (n: number) => `eeeeeeee-0000-4000-8000-${String(n).padStart(12, '0')}`

/** table, extra columns, route, address. `:st` is the store, `:loc` its first location. */
const SEEDS: { table: string; cols: string; values: string; route: string; n: number }[] = [
  {
    n: 1,
    table: 'discount',
    cols: 'title, method, code',
    values: "'Sweep test', 'percent', 'SWEEPTEST'",
    route: '/discounts/$id/',
  },
  {
    n: 2,
    table: 'article',
    cols: 'blog_id, title, handle',
    values: "(select id from blog where store_id = :'st' limit 1), 'Sweep test', 'sweep-test'",
    route: '/content/blog-posts/$id/',
  },
  {
    n: 3,
    table: 'customer_segment',
    cols: 'name',
    values: "'Sweep test'",
    route: '/customers/segments/$id/',
  },
  {
    n: 4,
    table: 'marketing_automation',
    cols: 'template, trigger, name, status',
    values: "'abandoned_checkout', 'checkout_abandoned', 'Sweep test', 'paused'",
    route: '/growth/automations/$id/',
  },
  {
    n: 5,
    table: 'marketing_campaign',
    cols: 'kind, name',
    values: "'email', 'Sweep test'",
    route: '/growth/campaigns/$id/',
  },
  {
    n: 6,
    table: 'catalog',
    cols: 'name, status',
    values: "'Sweep test', 'draft'",
    route: '/markets/catalogs/$id/',
  },
  { n: 7, table: 'rollout', cols: 'name', values: "'Sweep test'", route: '/markets/rollouts/$id/' },
  {
    n: 8,
    table: 'inbound_shipment',
    cols: 'number',
    values: '990001',
    route: '/stock/inbound-shipments/$id/',
  },
  { n: 9, table: 'supplier', cols: 'name', values: "'Sweep test'", route: '/stock/suppliers/$id/' },
  {
    n: 10,
    table: 'purchase_order',
    cols: 'number, supplier_name, location_id',
    values: "990001, 'Sweep test', :'loc'",
    route: '/stock/purchase-orders/$id/',
  },
  {
    n: 11,
    table: 'transfer',
    cols: 'number, from_location_id, to_location_id',
    values: "990001, :'loc', :'loc'",
    route: '/stock/transfers/$id/',
  },
  {
    n: 12,
    table: 'preorder_campaign',
    cols: 'name',
    values: "'Sweep test'",
    route: '/products/preorders/campaigns/$id/',
  },
  {
    n: 13,
    table: 'shipping_profile',
    cols: 'name',
    values: "'Sweep test'",
    route: '/settings/shipping/profiles/$id/',
  },
  {
    n: 14,
    table: 'data_request',
    cols: 'number, kind, source, due_at',
    values: "990001, 'export', 'other', now() + interval '30 days'",
    route: '/settings/privacy/requests/$id/',
  },
]

function psql(sql: string, vars: Record<string, string> = {}): string {
  const args = [
    'exec',
    '-i',
    CONTAINER,
    'psql',
    '-U',
    'postgres',
    '-d',
    'commerce',
    '-At',
    '-v',
    'ON_ERROR_STOP=1',
  ]
  for (const [k, v] of Object.entries(vars)) args.push('-v', `${k}=${v}`)
  const r = spawnSync('docker', args, { input: sql, encoding: 'utf8' })
  if (r.status !== 0) throw new Error(`psql failed: ${r.stderr}`)
  return r.stdout.trim()
}

const UNSEED = `begin;\n${SEEDS.map((s) => `delete from ${s.table} where id = '${id(s.n)}';`).join('\n')}\ncommit;\n`

/** Removes the test rows (safe to run any time: fixed ids only). */
export function unseed(): void {
  psql(UNSEED)
}

/** The store of a Better Auth organization. */
export function storeOf(organizationId: string): string {
  const st = psql(`select id from store where organization_id = :'org' limit 1;`, {
    org: organizationId,
  })
  if (!st) throw new Error('No store for the signed-in organization')
  return st
}

/** Adds the test rows and returns route → address for every `$param` page it can open. */
export function seed(st: string): Record<string, string> {
  unseed()
  const loc = psql(`select id from location where store_id = :'st' limit 1;`, { st })
  const inserts = SEEDS.map(
    (s) =>
      `insert into ${s.table} (id, store_id, ${s.cols}) values ('${id(s.n)}', :'st', ${s.values});`,
  )
  psql(`begin;\n${inserts.join('\n')}\ncommit;\n`, { st, loc })
  const urls: Record<string, string> = {}
  for (const s of SEEDS) urls[s.route] = s.route.replace('$id', id(s.n)).replace(/\/$/, '')
  const one = (sql: string) => psql(sql, { st }).split('\n')[0]?.split('|') ?? []
  const [domain] = one(`select id from store_domain where store_id = :'st' limit 1;`)
  if (domain) urls['/settings/domains/$id/'] = `/settings/domains/${domain}`
  const [zone] = one(`select id from shipping_zone where store_id = :'st' limit 1;`)
  if (zone) urls['/settings/shipping/zones/$id/'] = `/settings/shipping/zones/${zone}`
  const [company, contract] = one(
    `select company_id, id from company_contract where store_id = :'st' limit 1;`,
  )
  if (company && contract)
    urls['/customers/companies/$id/contracts/$contractId/'] =
      `/customers/companies/${company}/contracts/${contract}`
  const [product, variant] = one(
    `select v.product_id, v.id from variant v join product p on p.id = v.product_id where p.store_id = :'st' limit 1;`,
  )
  if (product && variant)
    urls['/products/$id/variants/$variantId'] = `/products/${product}/variants/${variant}`
  const [theme] = one(`select theme_id from theme_import where store_id = :'st' limit 1;`)
  if (theme)
    for (const page of ['import', 'uploaded', 'code', 'editor'])
      urls[`/online-store/themes/$id/${page}/`] = `/online-store/themes/${theme}/${page}`
  urls['/settings/notifications/$messageId/'] = '/settings/notifications/order_placed'
  urls['/settings/notifications/$messageId/edit/'] = '/settings/notifications/order_placed/edit'
  urls['/analytics/reports/$slug/'] = '/analytics/reports/sales-over-time'
  urls['/platform/stores/$id/'] = `/platform/stores/${st}`
  urls['/accept-invitation/$id/'] = '/accept-invitation/00000000-0000-4000-8000-000000000000'
  urls['/dev/emails/$template'] = '/dev/emails/order_placed'
  return urls
}
