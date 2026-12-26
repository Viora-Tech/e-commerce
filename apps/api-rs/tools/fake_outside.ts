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
 *     any other: 404. `…/stats`, `…/pageviews`, `…/metrics?type=` (umami.report, outside-send):
 *     `aaaaaaaa-…` Umami 3 stats with `comparison`, `dddddddd-…` Umami 2 `{ value, prev }`; metrics
 *     `type=path` and `utmCampaign` answer 400 (an older Umami), the rest ranked rows.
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
 *   Sender domains (outside-send-ses): identities under `.send.example.test` live in memory per side
 *   (CreateEmailIdentity / GetEmailIdentity / PutEmailIdentityMailFromAttributes / DeleteEmailIdentity).
 *   The first label's `-` parts decide: `v` verified, `f` failed until made again, `nomf` MAIL FROM
 *   refused, `taken` someone else's identity, `bad` create refused; anything else pending.
 */

import { google } from './fake_google'
import { cloudflare } from './fake_cloudflare'
import { meta, metaSeenBody } from './fake_meta'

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

/** The report's answers (outside-send); days follow `startAt` in IST, as Umami labels them. */
function umamiReport(id: string, what: string, search: URLSearchParams): Response {
  const json = (v: unknown, status = 200) => Response.json(v, { status })
  if (!id.startsWith('aaaaaaaa-') && !id.startsWith('dddddddd-')) return json({ error: 'Not found' }, 404)
  const day = (offset: number) => new Date(Number(search.get('startAt')) + 19_800_000 + offset * 86_400_000).toISOString().slice(0, 10)
  if (what === 'stats') {
    if (id.startsWith('dddddddd-')) return json({ pageviews: { value: 40, prev: 20 }, visitors: { value: '12', prev: 0 }, visits: { value: 16, prev: 8 }, bounces: { value: 6, prev: 9 }, totaltime: { value: 1234, prev: 0 } })
    return json({ pageviews: 30, visitors: 11, visits: 14, bounces: 5, totaltime: 700, comparison: { pageviews: 15, visitors: 0, visits: 7, bounces: 7, totaltime: 70 } })
  }
  if (what === 'pageviews') {
    return json({
      pageviews: [{ x: `${day(0)} 00:00:00`, y: 5 }, { x: `${day(0)}T00:00:00`, y: 2 }, { x: `${day(1)} 00:00:00`, y: '3' }, { x: 'junk', y: 9 }, { y: 1 }, 'x'],
      sessions: [{ x: `${day(0)} 00:00:00`, y: 2 }, { x: `${day(1)} 00:00:00`, y: -4 }, { x: 7 }],
    })
  }
  const type = search.get('type') ?? ''
  if (type === 'path' || type === 'utmCampaign') return json({ error: 'Bad type' }, 400)
  if (type === 'url') return json([{ x: '/a', y: 5 }, { x: '  ', y: 2 }, { x: ' /b ', y: '7' }, { x: null, y: 0 }, { x: '/c', y: 3 }, 'junk'])
  if (type === 'referrer') return json([{ x: 'example.test', y: 4 }, { x: '', y: 1 }])
  if (type === 'country') return json({ not: 'a list' })
  return json(Array.from({ length: 12 }, (_, i) => ({ x: `${type}-${i}`, y: 12 - i })))
}

function umami(path: string, headers: Headers, method = 'GET', body: unknown = null, search: URLSearchParams = new URLSearchParams()): Response {
  const json = (v: unknown, status = 200) => Response.json(v, { status })
  if ((headers.get('authorization') ?? '') !== 'Bearer um-good') return json({ error: 'Unauthorized' }, 401)
  const sub = /^\/api\/websites\/([^/]+)\/(stats|pageviews|metrics)$/.exec(path)
  if (sub) return umamiReport(decodeURIComponent(sub[1] ?? ''), sub[2] ?? '', search)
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

/** Sender-domain identities per side (`ts:<domain>` / `rs:<domain>`). */
const sesIds = new Map<string, { gen: number; mailFrom: string | null; tags: unknown }>()
const SEND_SUFFIX = '.send.example.test'

function sesIdentity(method: string, path: string, side: string, body: string): Response | null {
  const err = (status: number, type: string) => Response.json({ message: type }, { status, headers: { 'x-amzn-errortype': `${type}:http://internal.amazon.com/` } })
  const flags = (domain: string) => (domain.split('.')[0] ?? '').split('-')
  if (method === 'POST' && path === '/v2/email/identities') {
    const b = JSON.parse(body || '{}') as { EmailIdentity?: string; Tags?: unknown }
    const domain = b.EmailIdentity ?? ''
    if (!domain.endsWith(SEND_SUFFIX)) return null
    const f = flags(domain)
    if (f.includes('taken')) return err(400, 'AlreadyExistsException')
    if (f.includes('bad')) return err(400, 'BadRequestException')
    const prev = sesIds.get(`${side}:${domain}`)
    if (prev) return err(400, 'AlreadyExistsException')
    const gen = (sesGens.get(`${side}:${domain}`) ?? 0) + 1
    sesGens.set(`${side}:${domain}`, gen)
    sesIds.set(`${side}:${domain}`, { gen, mailFrom: null, tags: b.Tags ?? [] })
    return Response.json({ IdentityType: 'DOMAIN', VerifiedForSendingStatus: false, DkimAttributes: { SigningEnabled: true, Status: 'PENDING' } })
  }
  const m = /^\/v2\/email\/identities\/([^/]+)(\/mail-from)?$/.exec(path)
  if (!m) return null
  const domain = decodeURIComponent(m[1] ?? '')
  if (!domain.endsWith(SEND_SUFFIX)) return null
  const f = flags(domain)
  const key = `${side}:${domain}`
  const id = sesIds.get(key)
  if (m[2]) {
    if (method !== 'PUT') return err(404, 'UnknownOperationException')
    if (!id) return err(404, 'NotFoundException')
    if (f.includes('nomf')) return err(400, 'BadRequestException')
    id.mailFrom = (JSON.parse(body || '{}') as { MailFromDomain?: string }).MailFromDomain ?? null
    return Response.json({})
  }
  if (method === 'DELETE') {
    if (!id) return err(404, 'NotFoundException')
    sesIds.delete(key)
    return Response.json({})
  }
  if (f.includes('taken')) return Response.json({ IdentityType: 'DOMAIN', Tags: [{ Key: 'managed-by', Value: 'someone-else' }] })
  if (!id) return err(404, 'NotFoundException')
  const status = f.includes('v') ? 'SUCCESS' : f.includes('f') && id.gen === 1 ? 'FAILED' : 'PENDING'
  const tokens = ['a', 'b', 'c'].map((t) => `${t}${domain.length}tok${id.gen}`)
  return Response.json({
    IdentityType: 'DOMAIN',
    VerifiedForSendingStatus: status === 'SUCCESS',
    DkimAttributes: { SigningEnabled: true, Status: status, Tokens: tokens, ...(f.includes('v') ? {} : { SigningHostedZone: 'dkim.ap-south-1.amazonses.com' }) },
    ...(status === 'FAILED' ? { VerificationInfo: { ErrorType: 'HOST_NOT_FOUND' } } : {}),
    ...(id.mailFrom ? { MailFromAttributes: { MailFromDomain: id.mailFrom, MailFromDomainStatus: status === 'SUCCESS' ? 'SUCCESS' : 'PENDING', BehaviorOnMxFailure: 'USE_DEFAULT_VALUE' } } : {}),
    Tags: id.tags,
  })
}
const sesGens = new Map<string, number>()

function ses(path: string, headers: Headers, method = 'GET', side = 'ts', body = ''): Response {
  const err = (status: number, type: string) => Response.json({ message: type }, { status, headers: { 'x-amzn-errortype': `${type}:http://internal.amazon.com/` } })
  const key = /Credential=([^/]+)\//.exec(headers.get('authorization') ?? '')?.[1] ?? ''
  if (key === 'AKIAFAKEDENY') return err(403, 'AccessDeniedException')
  if (key !== 'AKIAFAKEGOOD' && key !== 'AKIAFAKEPAUSE') return err(403, 'UnrecognizedClientException')
  const own = sesIdentity(method, path, side, body)
  if (own) return own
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
      const isMeta = url.pathname.startsWith('/meta/')
      seen.push({ side, method: req.method, path: url.pathname, query: url.search, headers, body: isMeta ? metaSeenBody(text) : text })
      if (isMeta) return meta(url.pathname.slice(5), req.method, req.headers, text, url.searchParams)
      if (url.pathname.startsWith('/gb/')) return growthbook(url.pathname.slice(3), req.headers)
      if (url.pathname.startsWith('/um/')) return umami(url.pathname.slice(3), req.headers, req.method, text ? JSON.parse(text) : null, url.searchParams)
      if (url.pathname.startsWith('/ms/')) return meili(url.pathname.slice(3), req.method, req.headers)
      if (url.pathname.startsWith('/cw/')) return chatwoot(url.pathname.slice(3), url.searchParams, req.headers)
      if (url.pathname.startsWith('/ses/')) return ses(url.pathname.slice(4), req.headers, req.method, side, text)
      if (url.pathname.startsWith('/google/')) return google(req.method, url.pathname.slice(7), req.headers, text)
      if (url.pathname.startsWith('/cf/')) return cloudflare(side, req.method, url.pathname.slice(3), url.searchParams, req.headers, text)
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
