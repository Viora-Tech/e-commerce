/**
 * The account pages' plain forms parity: `POST /theme-actions/address-save`, `address-delete`
 * and `address-default` done by the Rust server (`src/actions/account.rs`) against Next's
 * (`lib/account-form-actions.ts`: its few lines copied here around the real `customerForSession`,
 * `createAddress`, `updateAddress`, `deleteAddress` and `setDefaultAddress`), on a SCRATCH copy of
 * the local database only (DATABASE_URL = the `app` login on the copy).
 *
 * Two shoppers of one store, A (TS) and B (Rust), get the same address book before each case and
 * the same post (B's address ids where A's are named). Compared per case: the status, the
 * `location`, the exact JSON text (B's ids read as A's), each side's book afterwards (every
 * column but the id and times, in `listAddresses` order, and whether each row's `updated_at`
 * moved) and the customer's `default_address` snapshot (and whether its `updated_at` moved). A
 * Rust hand-back (501 + x-rs-fallback) is done by TS for B, as Next does.
 *
 * Run (repo root): RS_BIN=<built storefront-rs> DATABASE_URL=postgres://app:...@localhost/<copy>
 *   ACCT_STORE=<store id> bunx vitest run
 *   --config apps/storefront-rs/tools/actions_parity/account.vitest.config.mts
 */
import { type ChildProcess, spawn } from 'node:child_process'
import { appendFileSync } from 'node:fs'
import { createDb, withStore } from '@commerce/db'
import { sql } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  createAddress,
  customerForSession,
  deleteAddress,
  setDefaultAddress,
  startCustomerSession,
  updateAddress,
} from '../../../../packages/core/src/index'

const app = createDb(process.env.DATABASE_URL as string)
const STORE = process.env.ACCT_STORE as string
const PORT = Number(process.env.RS_ACCT_PORT ?? 4642)
const BASE = `http://127.0.0.1:${PORT}/rs/actions`
const SECRET = 'rs-account-parity-not-real'
const SUFFIX = Math.random().toString(36).slice(2, 7)
const tally = { cases: 0, rustDid: 0, fallbacks: {} as Record<string, number> }

let rust: ChildProcess | null = null
type Shopper = { id: string; token: string }
let A: Shopper
let B: Shopper
let C: Shopper
/** The fixture's address ids per shopper, by fixture index. */
const ids: Record<string, string[]> = {}

// ---------- Next's accountFormAction, around the real code ----------

const MAX_FIELD = 2000
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
type Answer = { status: number; location: string | null; body: string }

const field = (form: FormData, name: string): string => {
  const v = form.get(name)
  return typeof v === 'string' ? v.slice(0, MAX_FIELD) : ''
}

function addressInput(form: FormData, id: string): Record<string, unknown> {
  const p = `address-${id || 'new'}`
  return {
    name: field(form, `${p}-name`),
    phone: field(form, `${p}-phone`),
    line1: field(form, `${p}-line1`),
    line2: field(form, `${p}-line2`),
    city: field(form, `${p}-city`),
    stateCode: field(form, `${p}-state`),
    pincode: field(form, `${p}-pincode`),
    isDefault: field(form, 'isDefault') === 'true',
  }
}

async function tsAnswer(action: string, req: Request, token: string | null): Promise<Answer> {
  const json = (req.headers.get('accept') ?? '').includes('application/json')
  const go = (location: string, extra: Record<string, unknown>): Answer =>
    json
      ? { status: 200, location: null, body: JSON.stringify({ location, ...extra }) }
      : { status: 303, location, body: '' }
  const form = (await req.formData().catch(() => null)) ?? new FormData()
  const id = field(form, 'id')
  if (id && !UUID.test(id)) return { status: 422, location: null, body: 'Choose an address' }
  if (!id && action !== 'address-save') return { status: 422, location: null, body: 'Choose an address' }
  const me = await withStore(app, STORE, (tx) => customerForSession({ storeId: STORE, tx }, token, SECRET))
  if (!me) return go('/account/login', { ok: false })
  const ctx = (tx: Parameters<Parameters<typeof withStore>[2]>[0]) => ({ storeId: STORE, tx })
  if (action === 'address-save') {
    const input = addressInput(form, id)
    const r = await withStore(app, STORE, (tx) =>
      id ? updateAddress(ctx(tx), me.id, id, input) : createAddress(ctx(tx), me.id, input),
    )
    if (!r.ok) return go(`/account/addresses?edit=${id || 'new'}`, { ok: false, errors: r.errors })
  } else if (action === 'address-delete') {
    await withStore(app, STORE, (tx) => deleteAddress(ctx(tx), me.id, id))
  } else {
    await withStore(app, STORE, (tx) => setDefaultAddress(ctx(tx), me.id, id))
  }
  return go('/account/addresses', { ok: true })
}

// ---------- posts ----------

type Post = { fields: [string, string][]; multipart?: boolean; json?: boolean; signedOut?: 'none' | 'junk' }

function request(p: Post, token: string | null, url: string): Request {
  const headers: Record<string, string> = { 'x-store-id': STORE }
  if (p.json) headers.accept = 'application/json'
  if (p.signedOut === 'junk') headers.cookie = 'wc_customer=not-a-real-session-token-000'
  else if (p.signedOut !== 'none' && token) headers.cookie = `wc_customer=${token}`
  let body: BodyInit
  if (p.multipart) {
    const f = new FormData()
    for (const [k, v] of p.fields) f.append(k, v)
    body = f
  } else {
    headers['content-type'] = 'application/x-www-form-urlencoded'
    body = new URLSearchParams(p.fields).toString()
  }
  return new Request(url, { method: 'POST', headers, body })
}

/** `{{0}}`... in a post: that fixture address's id for the side posting; `{{c0}}`: C's. */
function forSide(p: Post, side: Shopper): Post {
  const swap = (s: string) =>
    s
      .replace(/\{\{c(\d+)\}\}/g, (_, i) => ids[C.id]?.[Number(i)] ?? '')
      .replace(/\{\{(\d+)\}\}/g, (_, i) => ids[side.id]?.[Number(i)] ?? '')
  return { ...p, fields: p.fields.map(([k, v]) => [swap(k), swap(v)]) }
}

async function rustAnswer(action: string, p: Post): Promise<Answer & { why: string | null }> {
  const req = request(p, B.token, `${BASE}/account/${action}`)
  const res = await fetch(req, { redirect: 'manual' })
  const body = await res.text()
  if (res.status === 501) {
    const why = res.headers.get('x-rs-fallback') ?? 'unknown'
    return { ...(await tsAnswer(action, request(p, B.token, 'http://next.local/'), p.signedOut ? null : B.token)), why }
  }
  return { status: res.status, location: res.headers.get('location'), body, why: null }
}

// ---------- books ----------

type Row = Record<string, unknown>
const FIXTURE = [
  { name: 'Asha Rao', line1: '14, MG Road', line2: null, city: 'Bengaluru', state_code: 'KA', pincode: '560001', phone: '9876543210', is_default: true, is_default_billing: false, label: 'home', business_name: null, gstin: null, age: 3 },
  { name: 'Asha & Co', line1: 'Tower B', line2: 'Floor 9', city: 'Gurugram', state_code: 'HR', pincode: '122002', phone: '9811122233', is_default: false, is_default_billing: true, label: 'office', business_name: 'Viora Tech', gstin: '06ABCDE1234F1Z5', age: 2 },
  { name: 'Ravi', line1: 'Near bus stand', line2: null, city: 'Leh', state_code: 'LA', pincode: '194101', phone: '7000000001', is_default: false, is_default_billing: false, label: null, business_name: null, gstin: null, age: 1 },
]

async function setBook(s: Shopper, rows: typeof FIXTURE, snapshot: boolean) {
  await withStore(app, STORE, async (tx) => {
    await tx.execute(sql`delete from customer_address where customer_id = ${s.id}`)
    const out: string[] = []
    for (const r of rows) {
      const got = await tx.execute(sql`insert into customer_address
        (id, store_id, customer_id, name, line1, line2, city, state_code, pincode, phone, is_default, is_default_billing, label, business_name, gstin, created_at, updated_at)
        values (gen_random_uuid(), ${STORE}, ${s.id}, ${r.name}, ${r.line1}, ${r.line2}, ${r.city}, ${r.state_code}, ${r.pincode}, ${r.phone}, ${r.is_default}, ${r.is_default_billing}, ${r.label}, ${r.business_name}, ${r.gstin},
          now() - make_interval(days => ${r.age}), now() - make_interval(days => ${r.age}))
        returning id`)
      out.push((got as unknown as { id: string }[])[0]?.id as string)
    }
    ids[s.id] = out
    const d = rows.find((r) => r.is_default)
    const snap = snapshot && d ? { name: d.name, line1: d.line1, line2: d.line2, city: d.city, stateCode: d.state_code, pincode: d.pincode, country: 'IN', phone: d.phone } : null
    await tx.execute(sql`update customer set default_address = ${snap ? JSON.stringify(snap) : null}::jsonb, updated_at = now() - interval '1 day' where id = ${s.id}`)
  })
}

async function book(s: Shopper, since: Date): Promise<{ rows: Row[]; snapshot: unknown; customerMoved: boolean }> {
  return withStore(app, STORE, async (tx) => {
    const rows = (await tx.execute(sql`select name, line1, line2, city, state_code, pincode, country, province, phone, label,
        is_default, is_default_billing, business_name, gstin, updated_at > ${since.toISOString()}::timestamptz as moved
      from customer_address where customer_id = ${s.id} order by is_default desc, created_at desc, id asc`)) as unknown as Row[]
    const [c] = (await tx.execute(sql`select default_address, updated_at > ${since.toISOString()}::timestamptz as moved from customer where id = ${s.id}`)) as unknown as Row[]
    return { rows: [...rows], snapshot: c?.default_address ?? null, customerMoved: Boolean(c?.moved) }
  })
}

/** B's ids in an answer read as A's. */
function asA(text: string | null): string | null {
  if (text === null) return null
  let t = text
  for (const [i, id] of (ids[B.id] ?? []).entries()) t = t.replaceAll(id, ids[A.id]?.[i] ?? '')
  return t
}

async function same(name: string, action: string, post: Post, rows: typeof FIXTURE = FIXTURE) {
  tally.cases += 1
  await setBook(A, rows, true)
  await setBook(B, rows, true)
  const since = new Date()
  await new Promise((r) => setTimeout(r, 5))
  const pa = forSide(post, A)
  const ts = await tsAnswer(action, request(pa, A.token, 'http://next.local/'), post.signedOut ? (post.signedOut === 'junk' ? 'not-a-real-session-token-000' : null) : A.token)
  const rs = await rustAnswer(action, forSide(post, B))
  if (rs.why) tally.fallbacks[rs.why] = (tally.fallbacks[rs.why] ?? 0) + 1
  else tally.rustDid += 1
  const [ba, bb] = [await book(A, since), await book(B, since)]
  expect({ status: rs.status, location: asA(rs.location), body: asA(rs.body) }, name).toEqual(ts)
  expect(bb, name).toEqual(ba)
  return { ts, rs, book: ba }
}

const addr = (id: string, v: Partial<Record<string, string>> = {}, isDefault = false): Post => {
  const p = `address-${id || 'new'}`
  const base: Record<string, string> = { name: 'Meera Iyer', phone: '9123456780', line1: '7 Lake View', line2: '', city: 'Chennai', state: 'TN', pincode: '600001', ...v }
  const fields: [string, string][] = [['id', id], ...Object.entries(base).map(([k, val]) => [`${p}-${k}`, val] as [string, string])]
  if (isDefault) fields.push(['isDefault', 'true'])
  return { fields }
}

beforeAll(async () => {
  const bin = process.env.RS_BIN
  if (!bin || !STORE) throw new Error('RS_BIN and ACCT_STORE are needed')
  const make = async (tag: string): Promise<Shopper> =>
    withStore(app, STORE, async (tx) => {
      const rows = (await tx.execute(sql`insert into customer (id, store_id, email, name) values (gen_random_uuid(), ${STORE}, ${`acct-${tag}-${SUFFIX}@parity.test`}, ${`Parity ${tag}`}) returning id`)) as unknown as { id: string }[]
      const id = rows[0]?.id as string
      const s = await startCustomerSession({ storeId: STORE, tx }, id)
      return { id, token: s.token }
    })
  A = await make('a')
  B = await make('b')
  C = await make('c')
  await setBook(C, FIXTURE, true)
  rust = spawn(bin, [], {
    env: {
      ...process.env,
      DATABASE_URL_DIRECT: process.env.DATABASE_URL,
      RS_ALLOW_UNSIGNED: '1',
      SETTINGS_SECRET: SECRET,
      PORT: String(PORT),
      CACHE_SECS: '0',
      POOL: '4',
    },
    stdio: ['ignore', 'ignore', 'inherit'],
  })
  for (let i = 0; i < 300; i++) {
    const up = await fetch(`http://127.0.0.1:${PORT}/healthz`).then((r) => r.ok, () => false)
    if (up) return
    await new Promise((r) => setTimeout(r, 200))
  }
  throw new Error('storefront-rs did not start')
})

afterAll(async () => {
  rust?.kill()
  console.log(`ACCOUNT PARITY ${JSON.stringify(tally)}`)
  if (process.env.RS_PARITY_OUT) appendFileSync(process.env.RS_PARITY_OUT, `TALLY account ${JSON.stringify(tally)}\n`)
  await app.$client.end()
})

describe('address book plain forms: Rust = Next', () => {
  it('adds an address, default or not, and the first one always as default', async () => {
    await same('add', 'address-save', addr(''))
    await same('add default', 'address-save', addr('', {}, true))
    await same('add json', 'address-save', { ...addr(''), json: true })
    const { book } = await same('add first', 'address-save', addr(''), [])
    expect(book.rows[0]?.is_default).toBe(true)
    await same('add multipart', 'address-save', { ...addr('', {}, true), multipart: true, json: true })
  })

  it('checks the input like AddressInputSchema', async () => {
    const bad: Partial<Record<string, string>>[] = [
      { name: '', line1: '', city: '', state: '', pincode: '', phone: '' },
      { name: '   ', line1: '\u00a0', city: '\ufeff' },
      { name: 'x'.repeat(121), line1: 'y'.repeat(201), line2: 'z'.repeat(201), city: 'c'.repeat(81) },
      { name: '😀'.repeat(61) },
      { name: '😀'.repeat(60) },
      { name: '😀'.repeat(120) },
      { name: '😀'.repeat(121) },
      { line2: '😀'.repeat(201) },
      { city: 'e\u0301'.repeat(41) },
      { pincode: '012345' },
      { pincode: ' 560001 ' },
      { pincode: '５６０００１' },
      { pincode: '5600011' },
      { phone: '+91 98765 43210' },
      { phone: '098765 43210' },
      { phone: '5876543210' },
      { phone: '٩٨٧٦٥٤٣٢١٠' },
      { state: 'tn' },
      { state: ' ka ' },
      { state: 'XX' },
      { state: 'constructor' },
      { line2: '  Near park  ' },
      { name: '\u0085Asha\u0085' },
      { name: 'Ásha <b>&amp;</b> "Rao"' },
    ]
    for (const b of bad) {
      await same(`check ${JSON.stringify(b).slice(0, 60)}`, 'address-save', { ...addr('', b), json: true })
      await same(`check plain ${JSON.stringify(b).slice(0, 60)}`, 'address-save', addr('{{2}}', b))
    }
  })

  it('edits like updateAddress: default kept, billing kept, tags kept', async () => {
    await same('edit other to default', 'address-save', { ...addr('{{2}}', {}, true), json: true })
    await same('edit default switch off', 'address-save', addr('{{0}}'))
    await same('edit billing default', 'address-save', addr('{{1}}'))
    await same('edit billing to default', 'address-save', addr('{{1}}', {}, true))
    await same('edit unknown', 'address-save', { ...addr('01a2a000-0000-7000-8000-00000000dead'), json: true })
    await same('edit another shopper', 'address-save', { ...addr('{{c2}}'), json: true })
    const upper = addr('{{2}}')
    await same('edit upper-case id', 'address-save', {
      fields: upper.fields.map(([k, v]) => [k === 'id' ? k : k, k === 'id' ? v.toUpperCase() : v]),
      json: true,
    })
  })

  it('deletes and sets the default like the core functions', async () => {
    await same('delete default', 'address-delete', { fields: [['id', '{{0}}']] })
    await same('delete other', 'address-delete', { fields: [['id', '{{2}}']], json: true })
    await same('delete last', 'address-delete', { fields: [['id', '{{0}}']] }, [FIXTURE[0] as (typeof FIXTURE)[number]])
    await same('delete another shopper', 'address-delete', { fields: [['id', '{{c0}}']] })
    await same('default', 'address-default', { fields: [['id', '{{2}}']], json: true })
    await same('default again', 'address-default', { fields: [['id', '{{0}}']] })
    await same('default another shopper', 'address-default', { fields: [['id', '{{c1}}']] })
  })

  it('refuses a full book, a bad id, a missing id and a signed-out post the same way', async () => {
    const full = Array.from({ length: 20 }, (_, i) => ({ ...(FIXTURE[2] as (typeof FIXTURE)[number]), is_default: i === 0, age: i + 1 }))
    await same('full book', 'address-save', { ...addr(''), json: true }, full)
    await same('full book edit', 'address-save', { ...addr('{{3}}'), json: true }, full)
    await same('bad id', 'address-delete', { fields: [['id', 'nope']] })
    await same('braced id', 'address-default', { fields: [['id', '{01a2a000-0000-7000-8000-000000000001}']] })
    await same('no id delete', 'address-delete', { fields: [] })
    await same('no id default', 'address-default', { fields: [['id', '']] })
    await same('signed out', 'address-save', { ...addr(''), signedOut: 'none' })
    await same('signed out json', 'address-delete', { fields: [['id', '{{0}}']], signedOut: 'none', json: true })
    await same('junk session', 'address-default', { fields: [['id', '{{2}}']], signedOut: 'junk' })
    await same('signed out bad input', 'address-save', { ...addr('', { pincode: '1' }), signedOut: 'none', json: true })
  })

  it('cuts long values as String.slice does', async () => {
    await same('long line2', 'address-save', { ...addr('', { line2: 'a'.repeat(2500) }), json: true })
    await same('long at a pair', 'address-save', { ...addr('', { name: 'a'.repeat(1999) + '😀' }), json: true })
    await same('long name pair ok', 'address-save', { ...addr('', { name: 'a'.repeat(2000) + '😀' }), json: true })
    await same('repeated field', 'address-save', { fields: [...addr('').fields, ['address-new-name', 'Second']], json: true })
  })
})
