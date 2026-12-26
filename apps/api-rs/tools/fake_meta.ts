/**
 * Local fake of Meta's Graph API for the parity sweep (`/meta/<version>/...`; never the real
 * graph.facebook.com). Both sides read META_GRAPH_BASE_URL, so pixels.create / setToken / sendTest
 * land here. Tokens are made up and decide the answer:
 *   - `meta-good`: the read answers `{ id, name }`; events are taken.
 *   - `meta-sendonly`: the read is refused with #100 (a dataset token), events are taken.
 *   - `meta-expired`: #190 on both (the token ended; the message carries the token, to check masking).
 *   - `meta-boom`: 503 / #2 (transient: the caller's "try again").
 *   - any other: #100 on the read and on events.
 */

const TRACE = 'FakeTrace0001'

const err = (status: number, code: number, message: string, more: Record<string, unknown> = {}) =>
  Response.json({ error: { message, type: 'OAuthException', code, fbtrace_id: TRACE, ...more } }, { status })

/** Answer one request under `/meta`; `path` has the `/meta` prefix removed. */
export function meta(path: string, method: string, headers: Headers, body: string): Response {
  const events = /^\/v[0-9.]+\/([^/]+)\/events$/.exec(path)
  if (events && method === 'POST') {
    let sent: { access_token?: unknown; data?: unknown[] } = {}
    try {
      sent = JSON.parse(body)
    } catch {}
    const token = String(sent.access_token ?? '')
    if (token === 'meta-good' || token === 'meta-sendonly') {
      return Response.json({ events_received: Array.isArray(sent.data) ? sent.data.length : 0, messages: [], fbtrace_id: TRACE })
    }
    if (token === 'meta-expired') return err(400, 190, `Error validating access token: Session has expired. access_token=${token}`, { error_subcode: 463 })
    if (token === 'meta-boom') return err(503, 2, 'Service temporarily unavailable', { is_transient: true })
    return err(400, 100, 'Invalid parameter')
  }
  const read = /^\/v[0-9.]+\/([^/]+)$/.exec(path)
  if (read && method === 'GET') {
    const token = (headers.get('authorization') ?? '').replace(/^Bearer /, '')
    if (token === 'meta-good') return Response.json({ id: decodeURIComponent(read[1] ?? ''), name: 'Parity pixel' })
    if (token === 'meta-expired') return err(401, 190, `Error validating access token: the session for ${token} has expired`)
    if (token === 'meta-boom') return new Response('upstream down', { status: 500 })
    return err(400, 100, 'Unsupported get request. Object does not exist or missing permissions')
  }
  return err(404, 803, 'Some of the aliases you requested do not exist')
}

/**
 * The request body as the sweep compares it: a pixel test sends a fresh event id and the time of
 * sending, which differ between the two sides by design.
 */
export function metaSeenBody(body: string): string {
  try {
    const v = JSON.parse(body) as { data?: Array<Record<string, unknown>> }
    for (const e of v.data ?? []) {
      if ('event_id' in e) e.event_id = '<event-id>'
      if ('event_time' in e) e.event_time = '<time>'
    }
    return JSON.stringify(v)
  } catch {
    return body
  }
}
