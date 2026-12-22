/**
 * SOURCE OF TRUTH KEYWORDS: ipv4Fetch, Snapmint IPv4
 * WHAT:  A `fetch` for one HTTPS call that always connects over IPv4.
 * WHY:   Snapmint's Visibility V2 host sits behind Cloudflare, which answers 403 to any address
 *        Snapmint has not allow-listed. They allow-listed our server's IPv4 address, but the host
 *        also has IPv6 addresses, and a server with IPv6 may connect over it, so the call still got
 *        403 after the allow-listing (22 Dec 2026).
 * WHERE: SnapmintProvider.checkAvailability (the `ext` host only).
 */
import { request } from 'node:https'

// Typed as `fetch` for the request helper; Bun's `fetch` type also has `preconnect`, unused here.
export const ipv4Fetch = ((input: string | URL | Request, init?: RequestInit): Promise<Response> =>
  new Promise<Response>((resolve, reject) => {
    const url = new URL(input instanceof Request ? input.url : String(input))
    const headers = new Headers(init?.headers)
    const body = typeof init?.body === 'string' ? init.body : undefined
    if (body !== undefined) headers.set('content-length', String(Buffer.byteLength(body)))
    const req = request(
      url,
      {
        method: init?.method ?? 'GET',
        headers: Object.fromEntries(headers.entries()),
        family: 4,
        signal: init?.signal ?? undefined,
      },
      (res) => {
        const chunks: Buffer[] = []
        res.on('data', (c: Buffer) => chunks.push(c))
        res.on('error', reject)
        res.on('end', () => {
          const out = new Headers()
          for (const [k, v] of Object.entries(res.headers)) {
            if (typeof v === 'string') out.set(k, v)
            else if (Array.isArray(v)) out.set(k, v.join(', '))
          }
          const status = res.statusCode ?? 0
          const empty = status === 204 || status === 304
          resolve(
            new Response(empty ? null : Buffer.concat(chunks), {
              status,
              statusText: res.statusMessage ?? '',
              headers: out,
            }),
          )
        })
      },
    )
    req.on('error', reject)
    if (body !== undefined) req.write(body)
    req.end()
  })) as typeof fetch
