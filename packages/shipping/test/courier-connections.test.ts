/** SOURCE OF TRUTH: kept-open courier connection tests — WHAT: a price lookup reuses an idle connection past Node fetch's 4 s, is asked once more when that connection was already closed, keeps its timeout, and connections can be opened early; a booking is sent once / WHY: new connections made half of checkouts miss the courier prices (15 Dec 2026). A local server stands in for the courier. */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo, Socket } from 'node:net'
import { gzipSync } from 'node:zlib'
import { afterEach, describe, expect, it } from 'vitest'
import { courierLookupFetch, openCourierConnections } from '../src/courier-connections'
import { type CourierError, courierFetch, courierJson } from '../src/courier-error'

type Handler = (req: IncomingMessage, res: ServerResponse, nth: number) => void

let server: Server | null = null
const sockets = new Set<Socket>()
/** Connections opened to the courier since it started. */
let opened = 0
/** Requests by method, in order. */
let seen: string[] = []

async function courier(handler: Handler): Promise<string> {
  opened = 0
  seen = []
  const s = createServer((req, res) => {
    seen.push(req.method ?? '')
    handler(req, res, seen.length)
  })
  // As Delhivery: idle connections stay open and no Keep-Alive hint says for how long.
  s.keepAliveTimeout = 0
  s.on('connection', (socket) => {
    opened += 1
    sockets.add(socket)
    socket.on('close', () => sockets.delete(socket))
  })
  await new Promise<void>((resolve) => s.listen(0, '127.0.0.1', resolve))
  server = s
  return `http://127.0.0.1:${(s.address() as AddressInfo).port}`
}

const ok: Handler = (_req, res) => {
  res.setHeader('Content-Type', 'application/json')
  // With a length a HEAD keeps the connection too, as the couriers' servers do.
  res.setHeader('Content-Length', '11')
  res.end('{"ok":true}')
}

const lookup = (url: string, init: Parameters<typeof courierFetch>[2] = {}) =>
  courierFetch('delhivery', url, { fetchImpl: courierLookupFetch, ...init })

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms))

afterEach(async () => {
  for (const s of sockets) s.destroy()
  await new Promise((resolve) => (server ? server.close(resolve) : resolve(null)))
  server = null
})

describe('courier price lookups', () => {
  it('reuse a connection that sat idle for longer than Node fetch keeps one (4 s)', async () => {
    const url = await courier(ok)
    expect(await courierJson('delhivery', await lookup(url))).toEqual({ ok: true })
    await pause(5_000)
    await lookup(url)
    expect(opened).toBe(1)
  }, 15_000)

  it('sends method, headers and body, and reads a compressed answer', async () => {
    let got: unknown = null
    const url = await courier((req, res) => {
      let body = ''
      req.on('data', (d) => {
        body += d
      })
      req.on('end', () => {
        got = { method: req.method, token: req.headers['rapidshyp-token'], body, path: req.url }
        res.setHeader('Content-Encoding', 'gzip')
        res.end(gzipSync('{"status":true}'))
      })
    })
    const res = await lookup(`${url}/check?a=1`, {
      method: 'POST',
      headers: { 'rapidshyp-token': 'k', 'Content-Type': 'application/json' },
      body: '{"pin":"560001"}',
    })
    expect(await courierJson('rapidshyp', res)).toEqual({ status: true })
    expect(got).toEqual({
      method: 'POST',
      token: 'k',
      body: '{"pin":"560001"}',
      path: '/check?a=1',
    })
  })

  it('ask once more when the kept connection turns out to be closed', async () => {
    const url = await courier((req, res, nth) => {
      if (nth === 2) req.socket.destroy()
      else ok(req, res, nth)
    })
    await lookup(url)
    expect((await lookup(url)).status).toBe(200)
    expect(seen).toHaveLength(3)
  })

  it('do not ask again when a new connection is reset', async () => {
    const url = await courier((req) => req.socket.destroy())
    await expect(lookup(url)).rejects.toMatchObject({ kind: 'unavailable' })
    expect(seen).toHaveLength(1)
  })

  it('keep the timeout, also while the answer is still arriving', async () => {
    const url = await courier((_req, res) => {
      res.write('{"ok":')
    })
    const err = (await lookup(url, { timeoutMs: 80 }).catch((e: unknown) => e)) as CourierError
    expect(err.kind).toBe('timeout')
  })

  it('map a refusal as before', async () => {
    const url = await courier((_req, res) => {
      res.statusCode = 401
      res.end()
    })
    await expect(lookup(url)).rejects.toMatchObject({ kind: 'auth', status: 401 })
  })
})

describe('opening connections early', () => {
  it('opens them once, and the next lookups use them', async () => {
    const url = await courier(ok)
    await openCourierConnections(url, 3)
    expect(opened).toBe(3)
    expect(seen).toEqual(['HEAD', 'HEAD', 'HEAD'])
    // A second shopper a moment later opens nothing more.
    await openCourierConnections(url, 3)
    expect(seen).toHaveLength(3)
    await Promise.all([lookup(url), lookup(url), lookup(url)])
    expect(opened).toBe(3)
  })

  it('never fails the caller when the courier is down', async () => {
    const url = await courier((req) => req.socket.destroy())
    await expect(openCourierConnections(url, 2)).resolves.toBeUndefined()
  })
})

describe('bookings', () => {
  it('are sent once, never again, when the connection is reset', async () => {
    const url = await courier((req) => req.socket.destroy())
    await expect(
      courierFetch('delhivery', url, { method: 'POST', body: 'format=json' }),
    ).rejects.toMatchObject({ kind: 'unavailable' })
    expect(seen).toEqual(['POST'])
  })
})
