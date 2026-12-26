/**
 * Local fakes of the outside services the admin calls (parity runs only; never a real service).
 * One bun server answers like each partner's API under its own path prefix, and records every
 * request so the parity tool can compare what TS and Rust sent: TS's fetch says `user-agent: Bun/…`,
 * reqwest sends none, which is how the log tells the two sides apart.
 *
 * GrowthBook (`/gb`): `GET /gb/api/features/<clientKey>` and `GET /gb/api/v1/experiments`.
 *   - client key `sdk-Good1234`: two features; `sdk-Enc12345`: an encrypted payload; `sdk-Junk1234`:
 *     not JSON; `sdk-Boom1234`: 500; any other: 404.
 *   - secret key `gb-good`: three experiments (one archived); `gb-bad`: 401; `gb-odd`: no list.
 *
 * Umami (`/um`): `GET /um/api/websites/<id>` with `authorization: Bearer um-good`, else 401.
 *   - id `aaaaaaaa-…`: a website; `bbbbbbbb-…`: no id in the answer; `cccccccc-…`: name is a number;
 *     any other: 404.
 *
 * Chatwoot (`/cw`): `api_access_token` `cw-good` (accounts 3 and "7"), `cw-other` (account 9 only),
 *   `cw-invalid` (422 with a message), `cw-empty` (an empty 200), else 401. Account 3's inboxes, contact
 *   search (`asha@example.test` → contact 11, `+919800000001` → contact 13) and contact 11's
 *   conversations; contact 13's conversations answer 500.
 *
 * SES (`/ses`, SESv2 REST as the AWS SDK calls it): GetAccount by access key (`AKIAFAKEGOOD` sandbox,
 *   `AKIAFAKEPAUSE` sending paused, `AKIAFAKEDENY` AccessDenied, else UnrecognizedClient);
 *   identities `verified@example.test` and `ok.example.test` verified, `unverified@example.test`
 *   not, others NotFound; configuration set `parity-set` only. SigV4 signs a date, so only the
 *   credential scope of `authorization` is compared.
 */

import { google } from './fake_google'

export type Seen = { side: 'ts' | 'rs'; method: string; path: string; query: string; headers: Record<string, string>; body: string }

const KEPT_HEADERS = ['accept', 'authorization', 'content-type', 'x-api-key', 'api_access_token']

const EXPERIMENTS = [
  { id: 'exp_1', trackingKey: 'hero-test', name: 'Hero test', status: 'running', archived: false, variations: [{ key: '0', name: 'Control' }, { key: '1', name: 'Big hero' }], phases: [{ dateStarted: '2026-12-01T00:00:00Z' }] },
  { id: 'exp_2', status: 'stopped', archived: false, variations: [{ name: 'A' }, 'junk', { key: 'b' }], phases: [{ dateStarted: '2026-10-01T00:00:00Z' }, { dateStarted: '2026-11-01T00:00:00Z' }], resultSummary: { status: 'won' } },
  { id: 'exp_3', trackingKey: 'old', name: 'Old', status: 'draft', archived: true, variations: [] },
  { name: 'not an experiment' },
]

function growthbook(path: string, headers: Headers): Response {
  const json = (v: unknown, status = 200) => Response.json(v, { status })
  const feat = /^\/api\/features\/([^/]+)$/.exec(path)
  if (feat) {
    const key = decodeURIComponent(feat[1] ?? '')
    if (key === 'sdk-Good1234') return json({ features: { 'new-cart': { defaultValue: false }, 'hero-test': { defaultValue: 'a' } } })
    if (key === 'sdk-Enc12345') return json({ encryptedFeatures: 'abc.def' })
    if (key === 'sdk-Junk1234') return new Response('<html>not json</html>', { headers: { 'content-type': 'text/html' } })
    if (key === 'sdk-Boom1234') return new Response('down', { status: 500 })
    return json({ status: 404, message: 'no such connection' }, 404)
  }
  if (path === '/api/v1/experiments') {
    const auth = headers.get('authorization') ?? ''
    if (auth === 'Bearer gb-good') return json({ experiments: EXPERIMENTS, limit: 100, offset: 0, count: EXPERIMENTS.length })
    if (auth === 'Bearer gb-odd') return json({ items: [] })
    return json({ message: 'unauthorized' }, 401)
  }
  return json({ message: 'not found' }, 404)
}

function umami(path: string, headers: Headers, method = 'GET', body: unknown = null): Response {
  const json = (v: unknown, status = 200) => Response.json(v, { status })
  if ((headers.get('authorization') ?? '') !== 'Bearer um-good') return json({ error: 'Unauthorized' }, 401)
  const site = /^\/api\/websites\/([^/]+)$/.exec(path)
  const id = site ? decodeURIComponent(site[1] ?? '') : ''
  if (id.startsWith('aaaaaaaa-')) return json({ id, name: '  Parity shop  ', domain: 'shop.example.test', createdAt: '2026-01-01T00:00:00Z' })
  if (id.startsWith('bbbbbbbb-')) return json({ name: 'No id' })
  if (id.startsWith('cccccccc-')) return json({ id, name: 42, domain: null })
  if (path === '/api/websites' && method === 'POST') {
    const name = String((body as { name?: unknown } | null)?.name ?? '')
    if (name.includes('refused')) return json({ error: 'bad' }, 400)
    if (name.includes('noid')) return json({ ok: true })
    return json({ id: 'DDDDDDDD-1111-4222-8333-444455556666', name })
  }
  return json({ error: 'Not found' }, 404)
}

/**
 * Meilisearch under /ms. Keys: `ms-good` works, `ms-nokeys` may not create keys (403 on
 * POST /keys), `ms-bad400` gets a 400 with a message on settings, `ms-taskfail` has every task
 * fail; anything else is a 401. Tasks succeed at once. Index stats: 7 documents, not indexing.
 */
function meili(path: string, method: string, headers: Headers): Response {
  const json = (v: unknown, status = 200) => Response.json(v, { status })
  const key = (headers.get('authorization') ?? '').replace(/^Bearer /, '')
  if (!['ms-good', 'ms-nokeys', 'ms-bad400', 'ms-taskfail'].includes(key)) return json({ message: 'The provided API key is invalid.' }, 401)
  if (path === '/version') return json({ pkgVersion: '1.12.0', commitSha: 'x', commitDate: 'y' })
  if (path === '/indexes' && method === 'POST') return json({ taskUid: 1, status: 'enqueued' }, 202)
  if (/^\/indexes\/[^/]+\/settings$/.test(path) && method === 'PATCH') {
    if (key === 'ms-bad400') return json({ message: '  Unknown field `typoTolerance`  ' }, 400)
    return json({ taskUid: 2, status: 'enqueued' }, 202)
  }
  const task = /^\/tasks\/(\d+)$/.exec(path)
  if (task) {
    if (key === 'ms-taskfail') return json({ uid: Number(task[1]), status: 'failed', error: { message: 'Index already exists.' } })
    return json({ uid: Number(task[1]), status: 'succeeded' })
  }
  if (/^\/indexes\/[^/]+\/stats$/.test(path)) return json({ numberOfDocuments: 7, isIndexing: false })
  if (path === '/keys' && method === 'POST') {
    if (key === 'ms-nokeys') return json({ message: 'no' }, 403)
    return json({ key: 'ms-search-key-1', uid: '6062abda-a5aa-4414-ac91-ecd7944c0f8d', name: 'storefront' }, 201)
  }
  if (/^\/keys\//.test(path) && method === 'DELETE') return new Response(null, { status: 204 })
  return json({ message: 'not here' }, 404)
}

function chatwoot(path: string, search: URLSearchParams, headers: Headers): Response {
  const json = (v: unknown, status = 200) => Response.json(v, { status })
  const token = headers.get('api_access_token') ?? ''
  if (token === 'cw-invalid') return json({ message: ' Token format is old ' }, 422)
  if (token === 'cw-empty') return new Response(null, { status: 200 })
  if (token !== 'cw-good' && token !== 'cw-other') return json({ error: 'Unauthorized' }, 401)
  if (path === '/api/v1/profile') {
    return json({ name: '  ', email: ' agent@example.test ', accounts: token === 'cw-good' ? [{ id: 3 }, { id: '7' }, { name: 'no id' }] : [{ id: 9 }] })
  }
  if (path === '/api/v1/accounts/3/inboxes') {
    return json({ payload: [{ id: 1, name: ' Website ', channel_type: 'Channel::WebWidget', website_token: 'webTOKEN123' }, { id: 'x1', name: 'Bad id' }, { id: 2, name: 'Mail', channel_type: 'Channel::Email' }] })
  }
  if (path === '/api/v1/accounts/3/contacts/search') {
    const q = search.get('q') ?? ''
    if (q === 'asha@example.test') return json({ payload: [{ id: 12, identifier: 'someone-else', email: 'asha@example.test' }, { id: '11', identifier: '', email: ' Asha@Example.TEST ' }] })
    if (q === '+919800000001') return json({ payload: [{ contact: { id: 13, phone_number: '+919800000001' } }] })
    return json({ payload: [] })
  }
  if (path === '/api/v1/accounts/3/contacts/11/conversations') {
    const long = 'x'.repeat(150)
    return json({ payload: [
      { id: 501, display_id: 41, status: 'resolved', inbox_id: 1, unread_count: 0, timestamp: 1_766_000_000, messages: [{ content: 'first' }, { content: '  ' }] },
      { id: 502, status: 'weird', inbox_id: '2', unread_count: '3', last_activity_at: '2026-12-20T10:00:00.000Z', messages: [{ content: long }] },
      { id: 503, display_id: 43, status: 'pending', created_at: 1_766_500_000_123, messages: [] },
      { display_id: 'nope' },
      'junk',
    ] })
  }
  return json({ error: 'boom' }, 500)
}

function ses(path: string, headers: Headers): Response {
  const err = (status: number, type: string) => Response.json({ message: type }, { status, headers: { 'x-amzn-errortype': `${type}:http://internal.amazon.com/` } })
  const key = /Credential=([^/]+)\//.exec(headers.get('authorization') ?? '')?.[1] ?? ''
  if (key === 'AKIAFAKEDENY') return err(403, 'AccessDeniedException')
  if (key !== 'AKIAFAKEGOOD' && key !== 'AKIAFAKEPAUSE') return err(403, 'UnrecognizedClientException')
  if (path === '/v2/email/account') return Response.json({ SendingEnabled: key !== 'AKIAFAKEPAUSE', ProductionAccessEnabled: false, EnforcementStatus: 'HEALTHY' })
  const id = /^\/v2\/email\/identities\/(.+)$/.exec(path)
  if (id) {
    const who = decodeURIComponent(id[1] ?? '')
    if (who === 'verified@example.test' || who === 'ok.example.test') return Response.json({ IdentityType: 'EMAIL_ADDRESS', VerifiedForSendingStatus: true })
    if (who === 'unverified@example.test') return Response.json({ IdentityType: 'EMAIL_ADDRESS', VerifiedForSendingStatus: false })
    return err(404, 'NotFoundException')
  }
  const set = /^\/v2\/email\/configuration-sets\/(.+)$/.exec(path)
  if (set) return decodeURIComponent(set[1] ?? '') === 'parity-set' ? Response.json({ ConfigurationSetName: 'parity-set' }) : err(404, 'NotFoundException')
  return err(404, 'UnknownOperationException')
}

export function startFakes(port: number) {
  const seen: Seen[] = []
  const server = Bun.serve({
    port,
    hostname: '127.0.0.1',
    async fetch(req) {
      const url = new URL(req.url)
      const headers: Record<string, string> = {}
      for (const k of KEPT_HEADERS) {
        const v = req.headers.get(k)
        if (v !== null) headers[k] = v
      }
      const ua = req.headers.get('user-agent') ?? ''
      const side = ua.startsWith('Bun') || ua.includes('aws-sdk-js') ? 'ts' : 'rs'
      if (url.pathname.startsWith('/ses/')) {
        // SigV4 signs the time and each side's own header set: keep the credential scope only.
        for (const k of Object.keys(headers)) delete headers[k]
        headers.authorization = /Credential=[^,]+/.exec(req.headers.get('authorization') ?? '')?.[0] ?? ''
      }
      const text = req.method === 'GET' ? '' : await req.text()
      seen.push({ side, method: req.method, path: url.pathname, query: url.search, headers, body: text })
      if (url.pathname.startsWith('/gb/')) return growthbook(url.pathname.slice(3), req.headers)
      if (url.pathname.startsWith('/um/')) return umami(url.pathname.slice(3), req.headers, req.method, text ? JSON.parse(text) : null)
      if (url.pathname.startsWith('/ms/')) return meili(url.pathname.slice(3), req.method, req.headers)
      if (url.pathname.startsWith('/cw/')) return chatwoot(url.pathname.slice(3), url.searchParams, req.headers)
      if (url.pathname.startsWith('/ses/')) return ses(url.pathname.slice(4), req.headers)
      if (url.pathname.startsWith('/google/')) return google(req.method, url.pathname.slice(7), req.headers, text)
      return new Response('no fake here', { status: 404 })
    },
  })
  return {
    origin: `http://127.0.0.1:${port}`,
    /** Requests since the last take, split by side; the log is emptied. */
    take() {
      const all = seen.splice(0)
      const strip = ({ side: _s, ...rest }: Seen) => rest
      return { ts: all.filter((s) => s.side === 'ts').map(strip), rs: all.filter((s) => s.side === 'rs').map(strip) }
    },
    stop: () => server.stop(true),
  }
}
