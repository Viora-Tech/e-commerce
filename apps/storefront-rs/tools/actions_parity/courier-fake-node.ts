/**
 * The api-rs courier fakes (apps/api-rs/tools/courier_fakes/*.ts) served from node:http, for
 * vitest (api-rs's own `courier_fake.ts` uses Bun.serve). Never a real courier: Rust is pointed
 * here with `STOREFRONT_RS_COURIER_FAKE`, the TS side through api-rs's `courier_fetch_shim.ts`,
 * which also refuses any courier host no fake claims.
 *
 *   const fake = await startNodeCourierFake()   // fake.url, fake.hosts, fake.requests(), fake.clear(), fake.stop()
 */
import { readdirSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { fileURLToPath } from 'node:url'
import type { CourierFake, FakeRequest } from '../../../api-rs/tools/courier_fake'

const NOISE = new Set(['x-courier-side', 'user-agent', 'accept-encoding', 'connection', 'host', 'content-length', 'x-courier-host', 'accept'])

export async function startNodeCourierFake() {
  const dir = fileURLToPath(new URL('../../../api-rs/tools/courier_fakes/', import.meta.url))
  const fakes: CourierFake[] = []
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.ts')).sort()) {
    fakes.push((await import(`../../../api-rs/tools/courier_fakes/${f}`)) as CourierFake)
  }
  const log: FakeRequest[] = []
  const server = createServer(async (req, res) => {
    const chunks: Buffer[] = []
    for await (const c of req) chunks.push(c as Buffer)
    const body = Buffer.concat(chunks).toString('utf8')
    const url = new URL(req.url ?? '/', 'http://127.0.0.1')
    const headers: Record<string, string> = {}
    for (const [k, v] of Object.entries(req.headers)) if (!NOISE.has(k) && typeof v === 'string') headers[k] = v
    const host = String(req.headers['x-courier-host'] ?? '')
    const side = req.headers['x-courier-side'] === 'ts' ? 'ts' : 'rs'
    const fr: FakeRequest = { side, host, method: req.method ?? 'GET', path: url.pathname, query: url.search, headers, body }
    log.push(fr)
    const fake = fakes.find((f) => f.hosts.includes(host))
    if (!fake) {
      res.writeHead(502, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ message: `no fake courier for ${host}` }))
      return
    }
    try {
      const a = await fake.handle(fr)
      res.writeHead(a.status ?? 200, { ...(a.bytes || a.text !== undefined ? {} : { 'content-type': 'application/json' }), ...(a.headers ?? {}) })
      if (a.bytes) res.end(Buffer.from(a.bytes))
      else if (a.text !== undefined) res.end(a.text)
      else res.end(JSON.stringify(a.json ?? {}))
    } catch (e) {
      res.writeHead(500)
      res.end(String(e))
    }
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()))
  const port = (server.address() as AddressInfo).port
  return {
    url: `http://127.0.0.1:${port}`,
    hosts: fakes.flatMap((f) => f.hosts),
    requests: () => [...log],
    /** Forget the log only: the fakes keep their tokens, as each side's adapters keep theirs. */
    clear: () => {
      log.length = 0
    },
    stop: () => new Promise<void>((r) => server.close(() => r())),
  }
}

/** What one side asked, comparable across sides: no headers (tokens differ), JSON bodies parsed, sorted. */
export function askedBy(log: FakeRequest[], side: 'ts' | 'rs') {
  const body = (b: string) => {
    try {
      return JSON.parse(b)
    } catch {
      return b
    }
  }
  return log
    .filter((r) => r.side === side)
    .map((r) => ({ host: r.host, method: r.method, path: r.path, query: [...new URLSearchParams(r.query)].sort(), body: body(r.body) }))
    .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)))
}
