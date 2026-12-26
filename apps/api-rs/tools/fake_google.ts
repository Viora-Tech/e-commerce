/**
 * A local fake of Google's OAuth token endpoint and the Search Console API (parity runs only;
 * never Google). Mounted by fake_outside.ts under `/google`: `GOOGLE_OAUTH_BASE_URL` is
 * `<origin>/google/oauth`, `SEARCH_CONSOLE_BASE_URL` is `<origin>/google/sc`. Every value is
 * made up.
 *
 * OAuth (`/oauth/token`, form): client `gsc-fake-client` / `gsc-fake-secret`, else 401
 *   invalid_client.
 *   - authorization_code: `code-good` (refresh `rt-good`, owner@example.test), `code-other`
 *     (`rt-other`, other@example.test), `code-noscope` (no webmasters scope), `code-norefresh`
 *     (no refresh token), `code-bad` (invalid_grant); a code_verifier that is not 43 characters
 *     is invalid_request.
 *   - refresh_token: `rt-good` → `at-good`, `rt-other` → `at-other`, `rt-revoked` invalid_grant,
 *     `rt-down` 503 server_error (no description), `rt-junk` a 500 that is not JSON.
 * Revoke (`/oauth/revoke`): always 200.
 *
 * Search Console (`/sc/webmasters/v3`), bearer `at-good` (five sites) or `at-other` (no list);
 *   anything else 401. Property `https://broken.example.test/` answers 403 to every query.
 *   searchAnalytics rows come from the dimensions and dates asked for, so both sides get the same.
 */

const CLIENT = { id: 'gsc-fake-client', secret: 'gsc-fake-secret' }
const SCOPES = 'openid https://www.googleapis.com/auth/userinfo.email https://www.googleapis.com/auth/webmasters'
const SITE = 'https://www.parity.example.test'

const b64u = (v: unknown) => Buffer.from(JSON.stringify(v)).toString('base64url')
const idToken = (email: string) => `${b64u({ alg: 'none' })}.${b64u({ iss: 'https://accounts.example.test', email })}.sig`
const json = (v: unknown, status = 200) => Response.json(v, { status })

function token(body: string): Response {
  const f = new URLSearchParams(body)
  if (f.get('client_id') !== CLIENT.id || f.get('client_secret') !== CLIENT.secret) {
    return json({ error: 'invalid_client', error_description: 'The OAuth client was not found.' }, 401)
  }
  if (f.get('grant_type') === 'authorization_code') {
    if ((f.get('code_verifier') ?? '').length !== 43) return json({ error: 'invalid_request', error_description: 'Missing code verifier.' }, 400)
    const code = f.get('code')
    const ok = (refresh: string | null, email: string, scope = SCOPES) => json({ access_token: 'at-good', expires_in: 3599, token_type: 'Bearer', scope, id_token: idToken(email), ...(refresh ? { refresh_token: refresh } : {}) })
    if (code === 'code-good') return ok('rt-good', 'owner@example.test')
    if (code === 'code-other') return ok('rt-other', 'other@example.test')
    if (code === 'code-noscope') return ok('rt-good', 'owner@example.test', 'openid email')
    if (code === 'code-norefresh') return ok(null, 'owner@example.test')
    return json({ error: 'invalid_grant', error_description: 'Bad Request' }, 400)
  }
  if (f.get('grant_type') === 'refresh_token') {
    const rt = f.get('refresh_token')
    if (rt === 'rt-good') return json({ access_token: 'at-good', expires_in: 3599, token_type: 'Bearer', scope: SCOPES })
    if (rt === 'rt-other') return json({ access_token: 'at-other', expires_in: 3599, token_type: 'Bearer', scope: SCOPES })
    if (rt === 'rt-down') return json({ error: 'server_error' }, 503)
    if (rt === 'rt-junk') return new Response('<html>oops</html>', { status: 500 })
    return json({ error: 'invalid_grant', error_description: 'Token has been expired or revoked.' }, 400)
  }
  return json({ error: 'unsupported_grant_type' }, 400)
}

/** A small stable number from text, for made-up counts. */
const seed = (s: string) => [...s].reduce((n, c) => (n * 31 + c.charCodeAt(0)) % 9973, 7)

function rows(dimensions: string[], startDate: string): unknown[] {
  const k = seed(startDate) % 7
  const dims = dimensions.join(',')
  const row = (keys: string[], clicks: number, impressions: number, position: number) => ({ keys, clicks, impressions, ctr: impressions ? clicks / impressions : 0, position })
  if (dims === '') return [{ clicks: 120 + k, impressions: 4000 + 10 * k, ctr: 0.03, position: 9.4 + k / 10 }]
  if (dims === 'page') {
    return [
      row([`${SITE}/products/gsc-tee`], 40 + k, 900, 4.2),
      row([`${SITE}/collections/tees/products/GSC-Tee/`], 5, 300, 6.5),
      row([`${SITE}/products/gsc-mug`], 3 * k, 600 + k, 12.3),
      row([`${SITE}/`], 60 - k, 2000, 2.1),
      row([`${SITE}/pages/about%20us`], 0, 150, 18),
      row([`${SITE}/blogs/news/%E0%A4%`], 1, 20, 30),
    ]
  }
  if (dims === 'query') return [row(['gsc tee'], 30 + k, 700, 3.3), row(['parity mug'], 2 * k, 500, 11), row(['cheap tee'], 7 - k, 140, 9.5)]
  if (dims === 'page,query') {
    return [row([`${SITE}/products/gsc-tee`, 'gsc tee'], 30, 600, 3.1), row([`${SITE}/products/gsc-tee`, 'blue tee'], 4, 200, 7.7), row([`${SITE}/products/gsc-mug`, 'parity mug'], 2, 450, 12)]
  }
  if (dims === 'device') return [row(['MOBILE'], 80, 3000, 9), row(['DESKTOP'], 35 + k, 900, 8), row(['TABLET'], 1, 100, 10)]
  if (dims === 'country') return [row(['ind'], 100, 3500, 9), row(['usa'], 15, 400, 12), { keys: ['gbr'] }]
  return []
}

function searchConsole(method: string, path: string, headers: Headers, body: string): Response {
  const auth = headers.get('authorization') ?? ''
  if (auth !== 'Bearer at-good' && auth !== 'Bearer at-other') return json({ error: { code: 401, message: 'Request had invalid authentication credentials.' } }, 401)
  if (method === 'GET' && path === '/sites') {
    if (auth === 'Bearer at-other') return json({})
    return json({
      siteEntry: [
        { siteUrl: `${SITE}/`, permissionLevel: 'siteOwner' },
        { siteUrl: 'sc-domain:parity.example.test', permissionLevel: 'siteFullUser' },
        { siteUrl: 'http://parity.example.test/', permissionLevel: 'siteRestrictedUser' },
        { siteUrl: 'https://unverified.example.test/', permissionLevel: 'siteUnverifiedUser' },
        { siteUrl: 'https://broken.example.test/' },
        { permissionLevel: 'siteOwner' },
      ],
    })
  }
  const m = /^\/sites\/([^/]+)(\/.*)$/.exec(path)
  if (!m) return json({ error: { code: 404, message: 'Not found' } }, 404)
  const site = decodeURIComponent(m[1] ?? '')
  const rest = m[2] ?? ''
  if (site === 'https://broken.example.test/') return json({ error: { code: 403, message: "User does not have sufficient permission for site 'https://broken.example.test/'." } }, 403)
  if (method === 'POST' && rest === '/searchAnalytics/query') {
    const q = JSON.parse(body || '{}') as { dimensions?: string[]; startDate?: string }
    return json({ rows: rows(q.dimensions ?? [], q.startDate ?? ''), responseAggregationType: 'byPage' })
  }
  if (method === 'GET' && rest === '/sitemaps') {
    return json({
      sitemap: [
        { path: `${SITE}/sitemap.xml`, lastSubmitted: '2026-12-01T00:00:00.000Z', lastDownloaded: '2026-12-02T00:00:00.000Z', isPending: false, isSitemapsIndex: true, warnings: '2', errors: '0', contents: [{ type: 'web', submitted: '40', indexed: '0' }, { type: 'image', submitted: ' 5 ' }] },
        { path: '', warnings: '1' },
        { path: `${SITE}/old.xml`, isPending: true, warnings: 'x', errors: '0x3', contents: [{ type: 'web' }] },
      ],
    })
  }
  if (method === 'PUT' && rest.startsWith('/sitemaps/')) return new Response(null, { status: 200 })
  return json({ error: { code: 404, message: 'Not found' } }, 404)
}

/** `path` is what follows `/google`. */
export function google(method: string, path: string, headers: Headers, body: string): Response {
  if (method === 'POST' && path === '/oauth/token') return token(body)
  if (method === 'POST' && path === '/oauth/revoke') return new Response(null, { status: 200 })
  if (path.startsWith('/sc/webmasters/v3/')) return searchConsole(method, path.slice('/sc/webmasters/v3'.length), headers, body)
  return json({ error: 'not found' }, 404)
}
