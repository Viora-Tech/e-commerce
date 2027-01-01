/**
 * Parity for the plain Next routes api-rs answers (`src/next_routes`): the TS route handler,
 * imported and called in process, against api-rs over HTTP, request by request. Compares the
 * status, the body bytes and the headers the route sets itself. No database, no outside calls:
 *
 *   - `GET /api/platform/meta/deletion` (group `meta-deletion`): codes signed with the test
 *     secret, broken ones, empty, too long.
 *   - `GET /uploads/{*key}` (group `uploads`): a temporary folder with made-up files (png, svg,
 *     mp4, a folder named like a file), missing keys, other types, traversal attempts.
 *
 * The routes that need a session and the database (label, OAuth callbacks, `PUT /api/uploads`)
 * are covered by the Rust unit tests in `src/next_routes/*.rs`, not here.
 *
 *   bun --no-env-file apps/api-rs/tools/route_parity.ts
 *
 * Env: `TS_ROOT` (a checkout whose node_modules are installed; default this repo; its copies of
 * the route files must be byte-equal to this repo's), `API_RS_BIN` (start api-rs here; else it must
 * already run at `API_RS` with the env below), `API_RS` (default http://127.0.0.1:4659).
 */
import { createHmac } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const HERE = resolve(import.meta.dir, '../../..')
const TS_ROOT = resolve(process.env.TS_ROOT ?? HERE)
const RS = process.env.API_RS ?? 'http://127.0.0.1:4659'

// The TS files that decide these answers: the checkout we import from must hold this repo's.
const SOURCES = [
  'apps/admin/src/app/api/platform/meta/deletion/route.ts',
  'apps/admin/src/app/uploads/[...key]/route.ts',
  'packages/core/src/providers/local-storage.ts',
  'packages/core/src/platform-apps/meta-callbacks.ts',
  'packages/storage/src/keys.ts',
]
for (const f of SOURCES) {
  if (!readFileSync(join(TS_ROOT, f)).equals(readFileSync(join(HERE, f)))) {
    console.error(`TS_ROOT's ${f} differs from this repo's: refusing to compare`)
    process.exit(2)
  }
}

// Made-up values only.
const SECRET = 'api-rs-route-parity-settings-0123456789'
const dir = mkdtempSync(join(tmpdir(), 'api-rs-route-parity-'))
process.env.SETTINGS_SECRET = SECRET
process.env.LOCAL_STORAGE_DIR = dir
delete process.env.LOCAL_UPLOAD_ROOT
// `settingsSecret()` validates the whole env: placeholders, nothing here connects to them.
process.env.DATABASE_URL = 'postgres://app:app@127.0.0.1:1/none'
process.env.DATABASE_URL_OWNER = 'postgres://postgres:postgres@127.0.0.1:1/none'
process.env.REDIS_URL = 'redis://127.0.0.1:1'

const store = 'stores/0b0e8f0e-0000-4000-8000-000000000001'
const files: Record<string, Uint8Array> = {
  [`${store}/media/a.png`]: new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]),
  [`${store}/media/B.JPG`]: new Uint8Array([0xff, 0xd8, 0xff, 9]),
  [`${store}/media/logo.svg`]: new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"/>'),
  [`${store}/media/clip.mp4`]: new Uint8Array(200_000).map((_, i) => i % 251),
  [`${store}/media/note.txt`]: new TextEncoder().encode('text'),
  [`${store}/media/a b.webp`]: new Uint8Array([1]),
}
for (const [k, v] of Object.entries(files)) {
  mkdirSync(join(dir, k, '..'), { recursive: true })
  writeFileSync(join(dir, k), v)
}

let rs: ReturnType<typeof Bun.spawn> | undefined
if (process.env.API_RS_BIN) {
  rs = Bun.spawn([process.env.API_RS_BIN], {
    env: {
      ...process.env,
      PORT: new URL(RS).port,
      API_RS_ROUTES: 'meta-deletion,uploads',
      // No database is needed by these two; the pool never connects.
      DATABASE_URL: 'postgres://app:app@127.0.0.1:1/none',
      AUTH_SECRET: 'api-rs-route-parity-auth-0123456789',
    },
    stdout: 'ignore',
    stderr: 'inherit',
  })
  for (let i = 0; i < 100; i++) {
    if (await fetch(`${RS}/api/platform/meta/deletion`).then(() => true).catch(() => false)) break
    await Bun.sleep(100)
  }
}

const deletion = await import(join(TS_ROOT, 'apps/admin/src/app/api/platform/meta/deletion/route.ts'))
const uploads = await import(join(TS_ROOT, 'apps/admin/src/app/uploads/[...key]/route.ts'))
const { NextRequest } = await import(Bun.resolveSync('next/server', join(TS_ROOT, 'apps/admin')))

/** Headers the route sets itself (not the server's own: date, connection, x-api-rs ...). */
const COMPARED = ['content-type', 'content-length', 'cache-control', 'x-content-type-options', 'content-security-policy', 'content-disposition']

type Seen = { status: number; headers: Record<string, string>; body: string }
async function seen(r: Response, measured: boolean): Promise<Seen> {
  const bytes = new Uint8Array(await r.arrayBuffer())
  const headers: Record<string, string> = {}
  for (const h of COMPARED) {
    const v = r.headers.get(h)
    if (v !== null) headers[h] = v
  }
  if (!measured) {
    // Next adds content-length when it sends a buffered body; the handler's own Response has none.
    if (headers['content-length'] === undefined && r.status !== 204) headers['content-length'] = String(bytes.length)
    // Node's Response (undici) gives a string body `text/plain;charset=UTF-8`; Bun's in-process
    // Response leaves it unset until sent. Every body without a type in these routes is a string.
    if (headers['content-type'] === undefined && bytes.length) headers['content-type'] = 'text/plain;charset=UTF-8'
  }
  const sorted = Object.fromEntries(Object.entries(headers).sort(([a], [b]) => a.localeCompare(b)))
  return { status: r.status, headers: sorted, body: Buffer.from(bytes).toString('base64') }
}

let pass = 0
let fail = 0
async function compare(label: string, path: string, ts: () => Promise<Response>) {
  const want = await seen(await ts(), false)
  const res = await fetch(`${RS}${path}`)
  if (res.status === 501 && res.headers.get('x-api-rs') === 'fallback') {
    console.log(`HAND-BACK ${label}: ${res.headers.get('x-api-rs-reason')}`)
    fail++
    return
  }
  const got = await seen(res, true)
  const same = JSON.stringify(want) === JSON.stringify(got)
  if (same) pass++
  else fail++
  console.log(`${same ? 'ok  ' : 'DIFF'} ${label} ${want.status}${same ? '' : `\n  ts ${JSON.stringify(want).slice(0, 400)}\n  rs ${JSON.stringify(got).slice(0, 400)}`}`)
}

// ---- meta deletion
const codeMac = (body: string) => createHmac('sha256', `meta-deletion:${SECRET}`).update(body).digest('base64url').slice(0, 16)
const signed = (body: string) => `${body}-${codeMac(body)}`
const codes: [string, string | null][] = [
  ['signed', signed('m4x1abcd1234')],
  ['signed, mac with a dash', (() => { for (let i = 0; ; i++) { const c = signed(`k${i}`); if (c.slice(c.indexOf('-') + 1).includes('-')) return c } })()],
  ['no code', null],
  ['empty', ''],
  ['body only', 'm4x1abcd1234'],
  ['leading dash', `-${codeMac('x')}`],
  ['wrong mac', `m4x1abcd1234-${codeMac('other')}`],
  ['99 units', signed('a'.repeat(82))],
  ['100 units', signed('a'.repeat(83))],
  ['non-ascii body', signed('ल1')],
  ['plus as space', 'a+b-c'],
]
for (const [label, code] of codes) {
  const q = code === null ? '' : `?code=${encodeURIComponent(code)}`
  await compare(`deletion ${label}`, `/api/platform/meta/deletion${q}`, async () =>
    deletion.GET(new NextRequest(`http://localhost:3200/api/platform/meta/deletion${q}`)),
  )
}
await compare('deletion raw plus', '/api/platform/meta/deletion?code=a+b', async () =>
  deletion.GET(new NextRequest('http://localhost:3200/api/platform/meta/deletion?code=a+b')),
)

// ---- uploads GET
const keys = [
  `${store}/media/a.png`,
  `${store}/media/B.JPG`,
  `${store}/media/logo.svg`,
  `${store}/media/clip.mp4`,
  `${store}/media/note.txt`,
  `${store}/media/a b.webp`,
  `${store}/media/missing.png`,
  `${store}/media`,
  `${store}/%2e%2e/media/a.png`,
  `${store}/media/%252e%252e.png`,
  `${store}/media/a%5Cb.png`,
  `${store}/media/a%00.png`,
  'png',
]
for (const key of keys) {
  // The URL path keeps the escapes; Next hands the route each segment decoded.
  const path = `/uploads/${key.split('/').map((s) => (s.includes('%') ? s : encodeURIComponent(s))).join('/')}`
  // What reaches a server after URL parsing (`%2e%2e` is a dot segment there too).
  const sent = new URL(`http://localhost:3200${path}`).pathname
  const segments = sent.slice('/uploads/'.length).split('/').map((s) => decodeURIComponent(s))
  await compare(`uploads ${key}`, path, async () =>
    uploads.GET(new Request(`http://localhost:3200${path}`), { params: Promise.resolve({ key: segments }) }),
  )
}

rs?.kill()
rmSync(dir, { recursive: true, force: true })
console.log(`\n${pass} same, ${fail} different or handed back`)
process.exit(fail ? 1 : 0)
