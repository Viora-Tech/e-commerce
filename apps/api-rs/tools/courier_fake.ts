/**
 * A local stand-in for every courier API, for the parity harness. Never a real courier.
 *
 * Requests arrive with `x-courier-host` naming the host they were meant for (api-rs reroutes
 * when `API_RS_COURIER_FAKE` is set; TS through `courier_fetch_shim.ts`). Each courier's answers
 * live in `courier_fakes/<id>.ts`, exporting `hosts` (the hosts it owns) and `handle(req)`.
 * Every request is recorded so the harness can check that TS and Rust sent the same bodies:
 *   GET  /__requests  -> the recorded requests since the last reset
 *   POST /__reset     -> clears them (and lets handlers reset their own state)
 *
 *   import { startCourierFake } from './courier_fake'
 *   const fake = await startCourierFake()   // fake.url, fake.requests(), fake.reset(), fake.stop()
 */
import { readdirSync } from 'node:fs'
import { join } from 'node:path'

export type FakeRequest = {
  /** `ts` (through courier_fetch_shim.ts) or `rs` (api-rs). */
  side: 'ts' | 'rs'
  host: string
  method: string
  path: string
  query: string
  headers: Record<string, string>
  body: string
}

export type FakeAnswer = { status?: number; json?: unknown; text?: string; bytes?: Uint8Array; headers?: Record<string, string> }

export type CourierFake = {
  hosts: string[]
  handle: (req: FakeRequest) => FakeAnswer | Promise<FakeAnswer>
  reset?: () => void
}

/** Headers that differ by client and say nothing about what was asked. */
const NOISE = new Set(['x-courier-side', 'user-agent', 'accept-encoding', 'connection', 'host', 'content-length', 'x-courier-host', 'accept'])

async function loadFakes(): Promise<CourierFake[]> {
  const dir = join(import.meta.dir, 'courier_fakes')
  const out: CourierFake[] = []
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.ts')).sort()) {
    out.push((await import(join(dir, f))) as CourierFake)
  }
  return out
}

export async function startCourierFake(port = 0) {
  const fakes = await loadFakes()
  const log: FakeRequest[] = []
  const server = Bun.serve({
    port,
    hostname: '127.0.0.1',
    async fetch(request) {
      const url = new URL(request.url)
      if (url.pathname === '/__requests') return Response.json(log)
      if (url.pathname === '/__reset') {
        log.length = 0
        for (const f of fakes) f.reset?.()
        return new Response('ok')
      }
      const host = request.headers.get('x-courier-host') ?? ''
      const headers: Record<string, string> = {}
      request.headers.forEach((v, k) => {
        if (!NOISE.has(k)) headers[k] = v
      })
      const side = request.headers.get('x-courier-side') === 'ts' ? 'ts' : 'rs'
      const req: FakeRequest = { side, host, method: request.method, path: url.pathname, query: url.search, headers, body: await request.text() }
      log.push(req)
      const fake = fakes.find((f) => f.hosts.includes(host))
      if (!fake) return Response.json({ message: `no fake courier for ${host}` }, { status: 502 })
      const a = await fake.handle(req)
      const init = { status: a.status ?? 200, headers: a.headers ?? {} }
      if (a.bytes) return new Response(a.bytes, init)
      if (a.text !== undefined) return new Response(a.text, init)
      return Response.json(a.json ?? {}, init)
    },
  })
  const url = `http://127.0.0.1:${server.port}`
  return {
    url,
    hosts: fakes.flatMap((f) => f.hosts),
    requests: () => [...log],
    reset: () => {
      log.length = 0
      for (const f of fakes) f.reset?.()
    },
    stop: () => server.stop(true),
  }
}

/** What one side sent, in order, for comparing with the other side's. */
export const sentBy = (log: FakeRequest[], side: 'ts' | 'rs') =>
  log.filter((r) => r.side === side).map(({ side: _s, ...r }) => r)

if (import.meta.main) {
  const fake = await startCourierFake(Number(process.argv[2] ?? 0))
  console.log(`courier fake on ${fake.url}`)
}
