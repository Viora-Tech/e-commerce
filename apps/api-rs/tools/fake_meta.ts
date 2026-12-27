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
 * WhatsApp message templates (`/<waba>/message_templates`, PW_ONLY=whatsapp2), by bearer token:
 *   - `wa-good…`: two pages of templates (the second page's `next` points at graph.facebook.com,
 *     which neither side may follow); a POST is taken (PENDING), except `payment_pending` (refused
 *     with Meta's user-facing title and message) and `order_link` (no status: the caller's PENDING).
 *   - `wa-empty…`: no templates; a POST is taken.
 *   - `wa-denied…`: #100 with error_user_title / error_user_msg on both.
 *   - `wa-boom…`: the read answers 503 with a plain-text body; a POST 500 / #2.
 *   - `wa-odd…`: `data` is an object (TS trips over it; Rust hands the list back).
 */

const TRACE = 'FakeTrace0001'

const err = (status: number, code: number, message: string, more: Record<string, unknown> = {}) =>
  Response.json({ error: { message, type: 'OAuthException', code, fbtrace_id: TRACE, ...more } }, { status })

/** Answer one request under `/meta`; `path` has the `/meta` prefix removed. */
export function meta(path: string, method: string, headers: Headers, body: string, query: URLSearchParams = new URLSearchParams()): Response {
  const signup = whatsappSignup(path, method, body, query)
  if (signup) return signup
  const wa = whatsappTemplates(path, method, headers, body, query)
  if (wa) return wa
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

/** WhatsApp's message templates on a business account: the list (paged) and a submission. */
function whatsappTemplates(path: string, method: string, headers: Headers, body: string, q: URLSearchParams): Response | null {
  const m = /^\/(v[0-9.]+)\/([^/]+)\/message_templates$/.exec(path)
  if (!m) return null
  const [, version, waba] = m
  const token = (headers.get('authorization') ?? '').replace(/^Bearer /, '')
  const denied = () =>
    err(400, 100, '(#100) Invalid parameter', { error_user_title: 'Not allowed', error_user_msg: '  This account cannot manage message templates.  ' })
  if (method === 'GET') {
    if (token.startsWith('wa-denied')) return denied()
    if (token.startsWith('wa-boom')) return new Response('upstream down', { status: 503 })
    if (token.startsWith('wa-odd')) return Response.json({ data: { name: 'order_placed' } })
    if (token.startsWith('wa-empty')) return Response.json({ data: [], paging: {} })
    if (!token.startsWith('wa-good')) return err(401, 190, 'Invalid OAuth access token - Cannot parse access token')
    const body = (text: string) => [{ type: 'HEADER', format: 'TEXT', text: 'Update' }, { type: 'BODY', text }]
    if (q.get('after') === 'p2') {
      return Response.json({
        data: [
          { name: 'delivered', language: 'en', status: 'PAUSED', category: 'UTILITY', id: '9002' },
          { name: 'payment_received', language: 'hi', status: 'IN_APPEAL', category: 'UTILITY', rejected_reason: 'NONE', id: '9003' },
          { name: 'order_cancelled', language: 'en', status: 'APPROVED', category: 'UTILITY', components: null, id: '9004' },
          'not-a-template',
        ],
        paging: { cursors: { after: 'p3' }, next: `https://graph.facebook.com/${version}/${waba}/message_templates?after=p3` },
      })
    }
    return Response.json({
      data: [
        { name: 'login_code', language: 'en', status: 'APPROVED', category: 'AUTHENTICATION', rejected_reason: 'NONE', components: body('{{1}} is your verification code.'), id: '9010' },
        { name: 'order_placed', language: 'en_US', status: 'APPROVED', category: 'UTILITY', components: body('Hi {{1}}, {{2}} has received order #{{3}} for {{4}}.'), id: '9011' },
        { name: 'order_placed', language: 'en', status: 'PENDING', category: 'UTILITY', components: body('Hi {{1}}, {{2}} has your order #{{3}}.'), id: '9012' },
        { name: 'order_shipped', language: 'en', status: 'rejected', rejected_reason: 'INVALID_FORMAT', category: 'UTILITY', id: '9013' },
        { name: 'no_language', status: 'APPROVED', id: '9014' },
        { name: 'summer_sale', language: 'en', status: 'APPROVED', category: 'MARKETING', components: [{ type: 'BODY', text: 'Hi {{1}}, {{1}} our sale ends {{2}}.' }, { type: 'BUTTONS' }], id: '9015' },
      ],
      paging: { cursors: { after: 'p2' }, next: `http://${headers.get('host') ?? '127.0.0.1'}/meta/${version}/${waba}/message_templates?after=p2&limit=200` },
    })
  }
  if (method === 'POST') {
    let sent: { name?: unknown } = {}
    try {
      sent = JSON.parse(body)
    } catch {}
    if (token.startsWith('wa-denied')) return denied()
    if (token.startsWith('wa-boom')) return err(500, 2, 'Service temporarily unavailable', { is_transient: true })
    if (!token.startsWith('wa-good') && !token.startsWith('wa-empty')) return err(401, 190, 'Invalid OAuth access token - Cannot parse access token')
    if (sent.name === 'payment_pending') return err(400, 100, 'Invalid parameter', { error_subcode: 2388024, error_user_title: 'Message template already exists', error_user_msg: 'There is already English (US) content for this template.' })
    if (sent.name === 'order_link') return Response.json({ id: '9100' })
    return Response.json({ id: '9101', status: 'PENDING', category: 'UTILITY' })
  }
  return null
}

/**
 * WhatsApp Embedded Signup's finish (`platformApps.completeWhatsapp`, PW_ONLY=whatsapp3). The code
 * decides the token; the token (form body on a POST, query on a GET) decides the rest:
 *   - `code-wa-good…` → `wa-signup-good`; `code-wa-nosub…` → `wa-signup-nosub` (subscribing is
 *     refused, #200); `code-wa-empty…` → `{}` (no token: "Meta did not return access").
 *   - `/{waba}/phone_numbers`: waba `55555…` lists no number; others list `106540352242922`.
 *   - `/{phone}/register`: a phone id starting `999` is refused (#133005, the PIN mismatch).
 *   - `/{phone}?fields=…`: a phone id starting `888` answers 500 (the caller keeps nothing); asked
 *     for `is_on_biz_app` (a WhatsApp Business app number) it says true.
 *   - `/{phone}/smb_app_data` (Bearer token, JSON body): a phone id starting `777` is refused for
 *     contacts (#2593109); otherwise `req-<sync_type>`.
 */
export function whatsappSignup(path: string, method: string, body: string, q: URLSearchParams): Response | null {
  if (method === 'GET' && /^\/v[0-9.]+\/oauth\/access_token$/.test(path)) {
    const code = q.get('code') ?? ''
    if (code.startsWith('code-wa-good')) return Response.json({ access_token: 'wa-signup-good', token_type: 'bearer' })
    if (code.startsWith('code-wa-nosub')) return Response.json({ access_token: 'wa-signup-nosub', token_type: 'bearer' })
    if (code.startsWith('code-wa-empty')) return Response.json({})
    return null
  }
  const smb = /^\/v[0-9.]+\/([^/]+)\/smb_app_data$/.exec(path)
  if (smb && method === 'POST') {
    let syncType = ''
    try {
      syncType = String((JSON.parse(body) as { sync_type?: unknown }).sync_type ?? '')
    } catch {}
    if ((smb[1] ?? '').startsWith('777')) return err(400, 2593109, 'The business declined to share its app data.')
    return Response.json({ request_id: `req-${syncType}` })
  }
  const token = (method === 'POST' ? new URLSearchParams(body).get('access_token') : q.get('access_token')) ?? ''
  if (!token.startsWith('wa-signup-')) return null
  const sub = /^\/v[0-9.]+\/([^/]+)\/subscribed_apps$/.exec(path)
  if (sub && method === 'POST') {
    if (token === 'wa-signup-nosub') return err(403, 200, '(#200) Permissions error')
    return Response.json({ success: true })
  }
  const nums = /^\/v[0-9.]+\/([^/]+)\/phone_numbers$/.exec(path)
  if (nums && method === 'GET') {
    if ((nums[1] ?? '').startsWith('55555')) return Response.json({ data: [] })
    return Response.json({ data: [{ id: '106540352242922' }] })
  }
  const reg = /^\/v[0-9.]+\/([^/]+)\/register$/.exec(path)
  if (reg && method === 'POST') {
    if ((reg[1] ?? '').startsWith('999')) return err(400, 133005, 'Two step verification PIN mismatch.')
    return Response.json({ success: true })
  }
  const phone = /^\/v[0-9.]+\/([^/]+)$/.exec(path)
  if (phone && method === 'GET') {
    if ((phone[1] ?? '').startsWith('888')) return new Response('upstream down', { status: 500 })
    const biz = (q.get('fields') ?? '').includes('is_on_biz_app') ? { is_on_biz_app: true, platform_type: 'CLOUD_API' } : {}
    return Response.json({ display_phone_number: '+91 98765 43210', verified_name: 'Parity Store', quality_rating: 'GREEN', id: phone[1], ...biz })
  }
  return null
}
