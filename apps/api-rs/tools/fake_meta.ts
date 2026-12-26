/**
 * Local fake of Meta's Graph API for the parity sweep (`/meta/<version>/...`; never the real
 * graph.facebook.com). Both sides read META_GRAPH_BASE_URL, so pixels.create / setToken / sendTest
 * land here. Tokens are made up and decide the answer:
 *   - `meta-good`: the read answers `{ id, name }`; events are taken.
 *   - `meta-sendonly`: the read is refused with #100 (a dataset token), events are taken.
 *   - `meta-expired`: #190 on both (the token ended; the message carries the token, to check masking).
 *   - `meta-boom`: 503 / #2 (transient: the caller's "try again").
 *   - any other: #100 on the read and on events.
 * Social connect (`social.connect`) swaps a made-up popup code at `oauth/access_token`:
 *   - `code-social-good…`: a user token whose `me/accounts` lists a Page with Instagram and one without.
 *   - `code-social-none…`: a user token with no Pages (`no_pages`).
 *   - `code-social-down…`: Meta down on `me/accounts`.
 *   - any other code: #100, "Invalid verification code format."
 */

const TRACE = 'FakeTrace0001'

const err = (status: number, code: number, message: string, more: Record<string, unknown> = {}) =>
  Response.json({ error: { message, type: 'OAuthException', code, fbtrace_id: TRACE, ...more } }, { status })

/** Answer one request under `/meta`; `path` has the `/meta` prefix removed. */
export function meta(path: string, method: string, headers: Headers, body: string, query: URLSearchParams = new URLSearchParams()): Response {
  const social = socialConnect(path, method, query)
  if (social) return social
  const events = /^\/v[0-9.]+\/([^/]+)\/events$/.exec(path)
  if (events && method === 'POST') {
    let sent: { access_token?: unknown; data?: unknown[] } = {}
    try {
      sent = JSON.parse(body)
    } catch {}
    const token = String(sent.access_token ?? '')
    if (token.startsWith('meta-good') || token.startsWith('meta-sendonly')) {
      return Response.json({ events_received: Array.isArray(sent.data) ? sent.data.length : 0, messages: [], fbtrace_id: TRACE })
    }
    if (token.startsWith('meta-expired')) return err(400, 190, `Error validating access token: Session has expired. access_token=${token}`, { error_subcode: 463 })
    if (token.startsWith('meta-boom')) return err(503, 2, 'Service temporarily unavailable', { is_transient: true })
    return err(400, 100, 'Invalid parameter')
  }
  const read = /^\/v[0-9.]+\/([^/]+)$/.exec(path)
  if (read && method === 'GET') {
    const token = (headers.get('authorization') ?? '').replace(/^Bearer /, '')
    if (token.startsWith('meta-good')) return Response.json({ id: decodeURIComponent(read[1] ?? ''), name: 'Parity pixel' })
    if (token.startsWith('meta-expired')) return err(401, 190, `Error validating access token: the session for ${token} has expired`)
    if (token.startsWith('meta-boom')) return new Response('upstream down', { status: 500 })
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

/** `social.connect`'s three reads: the code swap, `me`, and `me/accounts`. */
function socialConnect(path: string, method: string, q: URLSearchParams): Response | null {
  if (method !== 'GET') return null
  if (/^\/v[0-9.]+\/oauth\/access_token$/.test(path)) {
    const code = q.get('code') ?? ''
    if (code.startsWith('code-social-good')) return Response.json({ access_token: 'social-user-good', token_type: 'bearer' })
    if (code.startsWith('code-social-none')) return Response.json({ access_token: 'social-user-none', token_type: 'bearer' })
    if (code.startsWith('code-social-down')) return Response.json({ access_token: 'social-user-down', token_type: 'bearer' })
    return err(400, 100, 'Invalid verification code format.')
  }
  const token = q.get('access_token') ?? ''
  if (!token.startsWith('social-')) return null
  if (/^\/v[0-9.]+\/me$/.test(path)) return Response.json({ id: '900000000000001' })
  if (/^\/v[0-9.]+\/me\/accounts$/.test(path)) {
    if (token === 'social-user-down') return err(503, 2, 'Service temporarily unavailable', { is_transient: true })
    if (token === 'social-user-none') return Response.json({ data: [], paging: {} })
    return Response.json({
      data: [
        {
          id: '710000000000001',
          name: 'Parity Page',
          access_token: 'social-page-one',
          picture: { data: { url: 'https://cdn.example.test/page.png' } },
          instagram_business_account: { id: '178000000000001', username: 'parity_ig', profile_picture_url: 'https://cdn.example.test/ig.png' },
        },
        { id: '710000000000002', name: 'Second Page' },
      ],
    })
  }
  return null
}
