/**
 * Parity for the two OAuth metadata documents api-rs answers in group `mcp`
 * (`/.well-known/oauth-authorization-server`, `/.well-known/oauth-protected-resource/api/mcp/<store>`):
 * the TS route handlers (imported and called in process) against api-rs over HTTP. Compares
 * status, `content-type`, the CORS headers and the body bytes. No database rows are read.
 *
 *   cd apps/api-rs/tools
 *   PARCELS_WT=<this checkout> PARCELS_SPA=<installed checkout> API_RS=http://127.0.0.1:4703 \
 *     bun --no-env-file --preload ./v1_db/preload.ts ./oauth_meta_parity.ts
 *   (api-rs with API_RS_ROUTES=mcp and the same ADMIN_URL as below)
 */
import { join } from 'node:path'

const WT = (process.env.PARCELS_WT ?? '').replace(/\\/g, '/')
const SPA = (process.env.PARCELS_SPA ?? '').replace(/\\/g, '/')
const RS = process.env.API_RS ?? 'http://127.0.0.1:4703'
process.env.ADMIN_URL = process.env.ADMIN_URL ?? 'http://localhost:3200/'
process.env.DATABASE_URL = process.env.DATABASE_URL ?? 'postgres://app:app@localhost:5432/none'
process.env.REDIS_URL = process.env.REDIS_URL ?? 'redis://127.0.0.1:6379/11'
process.env.AUTH_SECRET = process.env.AUTH_SECRET ?? 'oauth-meta-parity-secret-0123456789abcdef'
process.env.DATABASE_URL_OWNER =
  process.env.DATABASE_URL_OWNER ?? 'postgres://postgres:postgres@localhost:5432/none'
process.env.SETTINGS_SECRET = process.env.SETTINGS_SECRET ?? 'dev-only-settings-secret'
;(await import(Bun.resolveSync('evlog', join(SPA, 'packages/api')))).initLogger({ enabled: false })
const as = await import(`${WT}/apps/admin/src/app/.well-known/oauth-authorization-server/route.ts`)
const pr = await import(
  `${WT}/apps/admin/src/app/.well-known/oauth-protected-resource/api/mcp/[store]/route.ts`
)

const HEADERS = [
  'content-type',
  'access-control-allow-origin',
  'access-control-allow-methods',
  'access-control-allow-headers',
  'access-control-expose-headers',
]
/** The route runs on Node (Next), where `Response.json` says `application/json`; Bun adds a charset. */
const nodeType = (t: string | null) =>
  t === 'application/json;charset=utf-8' ? 'application/json' : t
const seen = async (r: Response, bun = false) => ({
  status: r.status,
  headers: HEADERS.map(
    (h) => `${h}=${h === 'content-type' && bun ? nodeType(r.headers.get(h)) : r.headers.get(h)}`,
  ),
  body: await r.text(),
})

let pass = 0
let fail = 0
const cases: [string, () => Promise<Response>, string][] = [
  ['authorization server', () => as.GET(), '/.well-known/oauth-authorization-server'],
  ...['waimers', 'a-b.c_d~e', 'UPPER', '9'].map((s): [string, () => Promise<Response>, string] => [
    `protected resource ${s}`,
    () => pr.GET(new Request('http://x'), { params: Promise.resolve({ store: s }) }),
    `/.well-known/oauth-protected-resource/api/mcp/${s}`,
  ]),
]
for (const [label, ts, path] of cases) {
  const a = await seen(await ts(), true)
  const res = await fetch(`${RS}${path}`)
  const b =
    res.headers.get('x-api-rs') === 'fallback'
      ? { back: res.headers.get('x-api-rs-reason') }
      : await seen(res)
  if (JSON.stringify(a) === JSON.stringify(b)) {
    pass++
    console.log(`ok   ${label}`)
  } else {
    fail++
    console.log(`DIFF ${label}\n  ts ${JSON.stringify(a)}\n  rs ${JSON.stringify(b)}`)
  }
}
const odd = await fetch(`${RS}/.well-known/oauth-protected-resource/api/mcp/a%20b`)
console.log(
  `${odd.headers.get('x-api-rs') === 'fallback' ? 'ok  ' : 'DIFF'} odd segment hands back (${odd.status})`,
)
console.log(`\n${pass} same, ${fail} different`)
process.exit(fail ? 1 : 0)
