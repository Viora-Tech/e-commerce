/**
 * Which admin procedures api-rs still has no Rust answer for at all: every procedure of
 * `appRouter` is called once on a running api-rs (`POST /api/rpc/<path>`, no session, body `{}`)
 * and the ones it hands back with reason `not ported` are listed by area. No session means no
 * procedure runs; a ported one answers 401 (or its own public answer). Inputs that hand back
 * are a different list (the `x-api-rs-reason` values, counted in `rust_handback`).
 *
 *   cd apps/api-rs/tools
 *   PARCELS_WT=<this checkout> PARCELS_SPA=<installed checkout> API_RS=http://127.0.0.1:4703 \
 *     bun --no-env-file --preload ./v1_db/preload.ts ./rpc_unrouted.ts
 */
const WT = (process.env.PARCELS_WT ?? '').replace(/\\/g, '/')
const RS = process.env.API_RS ?? 'http://127.0.0.1:4703'
const { routerProcedures } = await import(`${WT}/packages/api/src/mcp/action-catalogue.ts`)
const { appRouter } = await import(`${WT}/packages/api/src/routers/_app.ts`)
const all = (routerProcedures(appRouter) as { path: string }[]).map((p) => p.path).sort()
const left: string[] = []
const reasons = new Map<string, number>()
for (const path of all) {
  const res = await fetch(`${RS}/api/rpc/${path.replace(/\./g, '/')}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ json: {} }),
  })
  await res.text()
  const why =
    res.headers.get('x-api-rs') === 'fallback' ? (res.headers.get('x-api-rs-reason') ?? '?') : null
  if (why === 'not ported') left.push(path)
  else if (why) reasons.set(why, (reasons.get(why) ?? 0) + 1)
}
console.log(
  `${all.length} procedures, ${all.length - left.length} routed in api-rs, ${left.length} not ported:`,
)
for (const p of left) console.log(`  ${p}`)
if (reasons.size) {
  console.log('\nother hand-backs with no session and body {}:')
  for (const [r, n] of reasons) console.log(`  ${n} × ${r}`)
}
process.exit(0)
