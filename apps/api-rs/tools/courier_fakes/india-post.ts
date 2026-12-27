/**
 * Fake data.gov.in All India Pincode Directory API, the only HTTP call India Post makes
 * (packages/shipping-indiapost/src/pin-directory.ts). Answers are shaped as its `ApiAnswer`
 * (`{ status, total, records: [{ officename, officetype, delivery, district, statename }] }`).
 * Never the real API; keys and records are made up.
 *
 * By `api-key`:
 *   bad-key      HTTP 403 { error: 'Key not authorised' } (verifyCredentials' "did not accept")
 *   down-key     HTTP 500 (lookups fall back to the bundled directory or the digits)
 *   odd-key      { status: 'error' } with no records (bad_response, caught like a failure)
 *   anything else: records by `filters[pincode]`, below
 *
 * By `filters[pincode]`:
 *   110001  three New Delhi offices (two districts spelled the same, one sub office first)
 *   110011  one Delhi office in another sub area (same district: local)
 *   400001  two Mumbai offices (metro to metro from Delhi)
 *   781001  one Guwahati office, state ASSAM (special transit row)
 *   500001  "ANDHRA & TELANGANA"-style state with an ampersand (normalised to AND)
 *   999999  no records (no such PIN code)
 *   anything else: one branch office named after the PIN code, district TESTPUR, state TEST STATE
 */
import type { FakeAnswer, FakeRequest } from '../courier_fake'

export const hosts = ['api.data.gov.in']

type Rec = { officename: string; officetype: string; delivery: string; district: string; statename: string }

const rec = (officename: string, officetype: string, delivery: string, district: string, statename: string): Rec => ({
  officename,
  officetype,
  delivery,
  district,
  statename,
})

function recordsFor(pin: string): Rec[] {
  switch (pin) {
    case '110001':
      return [
        rec('Parliament Street S.O', 'SO', 'Non-Delivery', 'NEW DELHI', 'DELHI'),
        rec('New Delhi G.P.O.', 'HO', 'Delivery', 'NEW DELHI', 'DELHI'),
        rec('Connaught Place S.O', 'SO', 'Delivery', 'new delhi', 'DELHI'),
      ]
    case '110011':
      return [rec('Nirman Bhawan S.O', 'SO', 'Delivery', 'NEW DELHI', 'DELHI')]
    case '400001':
      return [
        rec('Mumbai G.P.O.', 'HO', 'Delivery', 'MUMBAI', 'MAHARASHTRA'),
        rec('Fort B.O', 'BO', 'Delivery', 'MUMBAI', 'MAHARASHTRA'),
      ]
    case '781001':
      return [rec('Guwahati G.P.O.', 'HO', 'Delivery', 'KAMRUP METRO', 'ASSAM')]
    case '500001':
      return [rec('Hyderabad G.P.O.', 'HO', 'Delivery', 'HYDERABAD', 'ANDHRA & TELANGANA')]
    case '999999':
      return []
    default:
      return [rec(`Test Office ${pin}`, 'BO', 'Delivery', 'TESTPUR', 'TEST STATE')]
  }
}

export function handle(req: FakeRequest): FakeAnswer {
  const route = `${req.method} ${req.path}`
  if (route !== 'GET /resource/5c2f62fe-5afa-4119-a499-fec9d604d5bd') {
    return { status: 404, json: { message: `fake data.gov.in: no route ${route}` } }
  }
  const q = new URLSearchParams(req.query)
  const key = q.get('api-key') ?? ''
  if (key === 'bad-key') return { status: 403, json: { error: 'Key not authorised' } }
  if (key === 'down-key') return { status: 500, text: 'upstream down' }
  if (key === 'odd-key') return { json: { status: 'error', message: 'Invalid request' } }
  const records = recordsFor(q.get('filters[pincode]') ?? '')
  return { json: { status: 'ok', total: records.length, count: records.length, records } }
}
