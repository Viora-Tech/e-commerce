/**
 * A local fake of the Shopify Admin GraphQL API for the Shopify importer's calls (parity sweep
 * section content12). One server per side; nothing reaches Shopify. Requests arrive as
 * `/{shop}.myshopify.com/admin/...`: api-rs builds that from `API_RS_SHOPIFY_FAKE`, TS through
 * `installShopifyFetchShim` (any `https://*.myshopify.com/...` is sent to the TS side's fake).
 * Made-up tokens only. The shop's first label picks the answer:
 *
 *   pw-ok       200: shop "PW Shopify", four scopes granted
 *   pw-noname   200: shop with a null name, no scopes
 *   pw-401 / pw-403 / pw-404   that status
 *   pw-500      500 every time (Retry-After: 1)
 *   pw-throttle 200 with a THROTTLED error every time (bucket empty, restore 50/s)
 *   pw-denied   200 with an ACCESS_DENIED error
 *   pw-nodata   200 with no data
 *   anything else 404
 */
export type ShopifyRequest = { method: string; path: string; token: string | null; contentType: string | null; body: unknown }

export const SHOPIFY_FAKE_TOKEN = 'shpat_pwfake0123456789abcdef'

const SCOPES = ['read_products', 'read_inventory', 'read_orders', 'read_customers']
const COST = { requestedQueryCost: 2, throttleStatus: { maximumAvailable: 1000, currentlyAvailable: 998, restoreRate: 50 } }

export function startShopifyFake() {
  const log: ShopifyRequest[] = []
  const json = (body: unknown, status = 200, headers: Record<string, string> = {}) => Response.json(body, { status, headers })
  const server = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    async fetch(req) {
      const url = new URL(req.url)
      const text = req.method === 'GET' ? '' : await req.text()
      let body: unknown = text
      try {
        body = text ? JSON.parse(text) : null
      } catch {}
      log.push({ method: req.method, path: url.pathname, token: req.headers.get('x-shopify-access-token'), contentType: req.headers.get('content-type'), body })
      const m = /^\/([a-z0-9-]+)\.myshopify\.com(\/.*)$/.exec(url.pathname)
      if (!m || !m[2]?.endsWith('/graphql.json')) return json({ errors: 'Not Found' }, 404)
      switch (m[1]) {
        case 'pw-ok':
          return json({
            data: { shop: { name: 'PW Shopify', myshopifyDomain: 'pw-ok.myshopify.com' }, currentAppInstallation: { accessScopes: SCOPES.map((handle) => ({ handle })) } },
            extensions: { cost: COST },
          })
        case 'pw-noname':
          return json({ data: { shop: { name: null, myshopifyDomain: 'pw-noname.myshopify.com' }, currentAppInstallation: { accessScopes: [] } }, extensions: { cost: COST } })
        case 'pw-401':
          return json({ errors: '[API] Invalid API key or access token' }, 401)
        case 'pw-403':
          return json({ errors: 'Forbidden' }, 403)
        case 'pw-404':
          return json({ errors: 'Not Found' }, 404)
        case 'pw-500':
          return json({ errors: 'Internal error' }, 500, { 'retry-after': '1' })
        case 'pw-throttle':
          return json({
            errors: [{ message: 'Throttled', extensions: { code: 'THROTTLED' } }],
            extensions: { cost: { requestedQueryCost: 10, throttleStatus: { maximumAvailable: 1000, currentlyAvailable: 0, restoreRate: 50 } } },
          })
        case 'pw-denied':
          return json({ errors: [{ message: 'Access denied for shop field.', extensions: { code: 'ACCESS_DENIED' } }, { message: 'Second problem.' }] })
        case 'pw-nodata':
          return json({ extensions: { cost: COST } })
        default:
          return json({ errors: 'Not Found' }, 404)
      }
    },
  })
  return {
    url: `http://127.0.0.1:${server.port}`,
    /** The requests seen since the last take, emptied. */
    take: () => log.splice(0, log.length),
    stop: () => server.stop(true),
  }
}

/** TS's side: every `https://*.myshopify.com/...` fetch goes to `origin/{shop}/...` instead. */
export function installShopifyFetchShim(origin: string) {
  const real = globalThis.fetch
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
    const m = /^https:\/\/([a-z0-9][a-z0-9-]*\.myshopify\.com)(\/.*)?$/i.exec(url)
    if (m) return real(`${origin}/${m[1]}${m[2] ?? '/'}`, init)
    return real(input as string, init)
  }) as typeof fetch
}
