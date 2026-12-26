/**
 * Cloudflare for SaaS custom hostnames, faked for parity runs (never the real API), under `/cf`
 * of the shared fake server (fake_outside.ts). Both sides reach it through
 * CLOUDFLARE_API_BASE_URL = `<fake>/cf/client/v4`. Each side has its own hostnames (TS's fetch says
 * `Bun/…`), so TS's and Rust's calls see the same answers in the same order.
 *
 * Token `Bearer cf-good-token`, else 403. By hostname:
 *   - `shop.cf-held.test`: always there, `blocked`; a refresh leaves it blocked.
 *   - `shop.cf-down.test`: every call answers 500.
 *   - `shop.cf-refuse.test`: the create answers 409 (refused) and the list stays empty.
 *   - `shop.cf-proxied.test`: created pending; a refresh turns it `active` with the certificate
 *     still validating and a CAA validation error.
 *   - any other: created pending (ownership TXT + certificate TXT); a refresh turns it and its
 *     certificate `active`.
 */

type Hostname = {
  id: string
  hostname: string
  status: string
  verification_errors: string[]
  ownership_verification: { type: string; name: string; value: string } | null
  ssl: { status: string; validation_errors: { message: string }[]; validation_records: { txt_name: string; txt_value: string }[] }
}

const state: Record<'ts' | 'rs', Map<string, Hostname>> = { ts: new Map(), rs: new Map() }

const held = (): Hostname => ({
  id: 'cf-shop.cf-held.test',
  hostname: 'shop.cf-held.test',
  status: 'blocked',
  verification_errors: ['custom hostname is a held zone'],
  ownership_verification: null,
  ssl: { status: 'pending_validation', validation_errors: [], validation_records: [] },
})

function fresh(hostname: string): Hostname {
  return {
    id: `cf-${hostname}`,
    hostname,
    status: 'pending',
    verification_errors: [],
    ownership_verification: { type: 'txt', name: `_cf-custom-hostname.${hostname}`, value: `cf-own-${hostname}` },
    ssl: { status: 'pending_validation', validation_errors: [], validation_records: [{ txt_name: `_acme-challenge.${hostname}.`, txt_value: `acme-${hostname}` }] },
  }
}

/** Forget every hostname (a new sweep section). */
export function resetCloudflare() {
  state.ts.clear()
  state.rs.clear()
}

export function cloudflare(side: 'ts' | 'rs', method: string, path: string, search: URLSearchParams, headers: Headers, body: string): Response {
  const ok = (result: unknown) => Response.json({ success: true, errors: [], messages: [], result })
  const fail = (status: number) => Response.json({ success: false, errors: [{ code: status, message: 'fake refusal' }], messages: [], result: null }, { status })
  if ((headers.get('authorization') ?? '') !== 'Bearer cf-good-token') return fail(403)
  const m = /^\/client\/v4\/zones\/([0-9a-f]{32})\/custom_hostnames(?:\/([^/]+))?$/.exec(path)
  if (!m) return fail(404)
  const mine = state[side]
  if (!mine.has('shop.cf-held.test')) mine.set('shop.cf-held.test', held())
  const id = m[2] ? decodeURIComponent(m[2]) : null
  const byId = id ? [...mine.values()].find((h) => h.id === id) : undefined
  if (method === 'GET' && !id) {
    const name = search.get('hostname.exact') ?? ''
    if (name === 'shop.cf-down.test') return fail(500)
    const h = mine.get(name)
    return ok(h ? [h] : [])
  }
  if (method === 'POST' && !id) {
    let wanted = ''
    try {
      wanted = String((JSON.parse(body) as { hostname?: unknown }).hostname ?? '')
    } catch {
      return fail(400)
    }
    if (wanted === 'shop.cf-down.test') return fail(500)
    if (wanted === 'shop.cf-refuse.test') return fail(409)
    if (mine.has(wanted)) return fail(409)
    const h = fresh(wanted)
    mine.set(wanted, h)
    return ok(h)
  }
  if (method === 'PATCH' && byId) {
    if (byId.status === 'blocked') return ok(byId)
    byId.status = 'active'
    byId.ownership_verification = null
    if (byId.hostname === 'shop.cf-proxied.test') {
      byId.ssl = { ...byId.ssl, status: 'pending_validation', validation_errors: [{ message: 'caa_error: CAA record prevents issuance' }] }
    } else {
      byId.ssl = { status: 'active', validation_errors: [], validation_records: [] }
    }
    return ok(byId)
  }
  if (method === 'DELETE' && byId) {
    mine.delete(byId.hostname)
    return ok({ id: byId.id })
  }
  return fail(404)
}
