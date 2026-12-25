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
 */

export type Seen = { side: 'ts' | 'rs'; method: string; path: string; query: string; headers: Record<string, string>; body: string }

const KEPT_HEADERS = ['accept', 'authorization', 'content-type', 'x-api-key']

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

function umami(path: string, headers: Headers): Response {
  const json = (v: unknown, status = 200) => Response.json(v, { status })
  if ((headers.get('authorization') ?? '') !== 'Bearer um-good') return json({ error: 'Unauthorized' }, 401)
  const site = /^\/api\/websites\/([^/]+)$/.exec(path)
  const id = site ? decodeURIComponent(site[1] ?? '') : ''
  if (id.startsWith('aaaaaaaa-')) return json({ id, name: '  Parity shop  ', domain: 'shop.example.test', createdAt: '2026-01-01T00:00:00Z' })
  if (id.startsWith('bbbbbbbb-')) return json({ name: 'No id' })
  if (id.startsWith('cccccccc-')) return json({ id, name: 42, domain: null })
  return json({ error: 'Not found' }, 404)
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
      const side = (req.headers.get('user-agent') ?? '').startsWith('Bun') ? 'ts' : 'rs'
      seen.push({ side, method: req.method, path: url.pathname, query: url.search, headers, body: req.method === 'GET' ? '' : await req.text() })
      if (url.pathname.startsWith('/gb/')) return growthbook(url.pathname.slice(3), req.headers)
      if (url.pathname.startsWith('/um/')) return umami(url.pathname.slice(3), req.headers)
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
