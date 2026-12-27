/**
 * Writes apps/api-rs/docs/api-map.md: every oRPC procedure of `appRouter` with its guard
 * (permission), input keys, kind (read / write / sensitive, from the MCP action catalogue),
 * router file and the order api-rs ports them in.
 *
 *   cd packages/api && bun ../../apps/api-rs/tools/api_map.ts
 *
 * The router is loaded for real (paths, input schemas). The guard is the real one each procedure
 * was built with (tools/guard-tags.ts tags the builders while they load); the source-text guess
 * (`name: can(permissions.X)`) only finds the router file. "Tables" are listed by hand for the procedures api-rs has ported
 * (PORTED below); the rest say what the kind implies.
 */
// First: tags the procedure builders as packages/api loads (see guard-tags.ts).
import { guardOf } from './guard-tags'
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { PORTED } from './ported'

// Loaded after guard-tags.ts is in place (a static import would load them before it runs).
const { approvalKind, isReadPath, routerProcedures } = await import(
  '../../../packages/api/src/mcp/action-catalogue'
)
const { appRouter } = await import('../../../packages/api/src/routers/_app')

const ROUTERS = join(import.meta.dir, '../../../packages/api/src/routers')
const OUT = join(import.meta.dir, '../docs/api-map.md')

type Guard = { file: string; guard: string }
const byName = new Map<string, Guard[]>()
const PERM_CONST = new Map<string, string>()

// permissions.ORDERS_READ -> orders.read
const statement = readFileSync(
  join(import.meta.dir, '../../../packages/core/src/permissions/statement.ts'),
  'utf8',
)
for (const m of statement.matchAll(/(\w+): permission\('(\w+)', '(\w+)'\)/g))
  PERM_CONST.set(m[1] as string, `${m[2]}.${m[3]}`)

const perm = (s: string) =>
  s
    .replace(/permissions\.(\w+)/g, (_, c: string) => PERM_CONST.get(c) ?? c)
    .replace(/\s+/g, ' ')
    .trim()

for (const f of readdirSync(ROUTERS)) {
  if (!f.endsWith('.ts')) continue
  const src = readFileSync(join(ROUTERS, f), 'utf8')
  const re =
    /^\s+(\w+): (can|canAny|canDetached)\(\s*([^,)\n]+(?:\[[^\]]*\])?)|^\s+(\w+): (storeProcedureDetached|storeProcedure|protectedProcedure|memberProcedure|platformProcedure|base)\b/gm
  // File-local aliases: `const read = () => can(permissions.X)` and `const getEdit = can(...)`.
  const aliases = new Map<string, string>()
  for (const a of src.matchAll(
    /^const (\w+) = (?:\(\) => )?(can|canAny|canDetached)\(\s*([^,)\n]+)/gm,
  )) {
    aliases.set(a[1] as string, `${a[2]}(${perm(a[3] as string)})`)
    // `const getEdit = can(...)` mounted as `getEdit,` (shorthand).
    if (new RegExp(`^\\s+${a[1]},?$`, 'm').test(src)) {
      const list = byName.get(a[1] as string) ?? []
      list.push({ file: f, guard: `${a[2]}(${perm(a[3] as string)})` })
      byName.set(a[1] as string, list)
    }
  }
  for (const m of src.matchAll(/^\s+(\w+): (\w+)\(\)/gm)) {
    const guard = aliases.get(m[2] as string)
    if (!guard) continue
    const list = byName.get(m[1] as string) ?? []
    list.push({ file: f, guard })
    byName.set(m[1] as string, list)
  }
  for (const m of src.matchAll(re)) {
    const name = (m[1] ?? m[4]) as string
    const guard = m[2] ? `${m[2]}(${perm(m[3] as string)})` : (m[5] as string)
    const list = byName.get(name) ?? []
    list.push({ file: f, guard })
    byName.set(name, list)
  }
}

const kebab = (s: string) => s.replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase()

function guardFor(path: string): Guard | null {
  const parts = path.split('.')
  const name = parts.at(-1) as string
  const found = byName.get(name) ?? []
  if (found.length === 1) return found[0] as Guard
  const ns = kebab(parts[0] as string)
  const sub = parts.length > 2 ? kebab(parts[1] as string) : ''
  const pick =
    found.find((g) => sub && g.file.startsWith(`${ns}-${sub}`)) ??
    found.find((g) => g.file === `${ns}.ts`) ??
    found.find((g) => g.file.startsWith(ns)) ??
    found.find((g) => g.file.startsWith(ns.replace(/s$/, '')))
  return pick ?? null
}

function inputKeys(proc: unknown): string {
  const schema = (proc as { '~orpc': { inputSchema?: unknown } })['~orpc'].inputSchema as
    | { _zod?: { def?: { type?: string; shape?: Record<string, unknown>; in?: unknown } } }
    | undefined
  if (!schema) return '—'
  let def = schema._zod?.def
  for (let i = 0; i < 4 && def && def.type !== 'object'; i++)
    def = (def.in as typeof schema | undefined)?._zod?.def ??
      ((def as { innerType?: typeof schema }).innerType?._zod?.def)
  if (!def?.shape) return def?.type ?? '?'
  return Object.keys(def.shape).join(', ') || '{}'
}

const MONEY =
  /^(orders\.(refund|capture|collectPayment|cancel|setStatus|deleteTestOrders|edit\w*|commitEdit|payWith\w*|markPaid\w*)|payments\.|storeCredit\.|giftCards\.(issue|adjust|disable)|returns\.(refund|approve)|billing\.)/
const TOP_READS: Record<string, number> = {
  orders: 1,
  products: 2,
  customers: 3,
  inventory: 4,
  analytics: 5,
  dashboard: 6,
  shipments: 7,
  collections: 8,
  discounts: 9,
  store: 10,
}

type Row = {
  path: string
  kind: string
  guard: string
  file: string
  input: string
  tier: number
  rank: number
}
const rows: Row[] = routerProcedures(appRouter).map(({ path, procedure }) => {
  const g = guardFor(path)
  const kind = isReadPath(path) ? 'read' : (approvalKind(path) ?? 'excluded')
  const ns = path.split('.')[0] as string
  const money = MONEY.test(path) || kind === 'sensitive'
  const tier = kind === 'read' ? (TOP_READS[ns] ? 1 : 2) : money ? 4 : 3
  return {
    path,
    kind,
    guard: guardOf(procedure) ?? g?.guard ?? '?',
    file: g?.file ?? '?',
    input: inputKeys(procedure),
    tier,
    rank: TOP_READS[ns] ?? 99,
  }
})
rows.sort((a, b) => a.tier - b.tier || a.rank - b.rank || a.path.localeCompare(b.path))

const TIER = {
  1: 'Tier 1 — high-traffic reads (orders, products, customers, inventory, analytics, dashboard …)',
  2: 'Tier 2 — other reads',
  3: 'Tier 3 — simple writes',
  4: 'Tier 4 — money and destructive writes (last; shadowed only)',
} as Record<number, string>

const count = (t: number) => rows.filter((r) => r.tier === t).length
const ported = rows.filter((r) => PORTED[r.path])
let md = `# api-rs map of the admin API

Generated by \`apps/api-rs/tools/api_map.ts\` from the live \`appRouter\` (${rows.length} procedures) on
${new Date().toISOString().slice(0, 10)}. Do not edit by hand; re-run the script.

- **kind**: the MCP action catalogue's class (\`isReadPath\` / \`approvalKind\`): \`read\`, \`write\`,
  \`sensitive\` (deletes, cancels or moves money), \`excluded\` (people-only: sign-in, tokens, approvals).
- **guard**: the procedure builder and its permission each procedure was built with. \`can(p)\`: the member
  must hold \`p\` (owners hold all); \`storeProcedure\`: any member; \`protectedProcedure\`: signed in,
  no store; \`platformProcedure\`: platform staff; \`base\`: public. \`?\`: not found by the parser.
- **input**: top-level input keys.
- Every store procedure runs in one \`withStore\` transaction (\`app.store_id\` + \`app.actor_name\`),
  writes an activity row for changes (\`recordChange\`), and may be held for approval
  (\`waitsForApproval\`) or need a step-up (\`requireStepUp\`). api-rs ports reads first; any
  write it takes must repeat those three.

## Port order

| Tier | Procedures | Ported in api-rs |
| --- | ---: | ---: |
${[1, 2, 3, 4].map((t) => `| ${TIER[t]} | ${count(t)} | ${rows.filter((r) => r.tier === t && PORTED[r.path]).length} |`).join('\n')}

## Ported (${ported.length})

| Procedure | Guard | Tables read / written | Side effects | Parity |
| --- | --- | --- | --- | --- |
${ported.map((r) => { const p = PORTED[r.path] as { tables: string; effects: string; parity: string }; return `| \`${r.path}\` | ${r.guard} | ${p.tables} | ${p.effects} | ${p.parity} |` }).join('\n')}
`
for (const t of [1, 2, 3, 4]) {
  md += `\n## ${TIER[t]}\n\n| # | Procedure | Kind | Guard | Input | Router file | api-rs |\n| ---: | --- | --- | --- | --- | --- | --- |\n`
  let i = 0
  for (const r of rows.filter((x) => x.tier === t)) {
    i++
    md += `| ${i} | \`${r.path}\` | ${r.kind} | ${r.guard} | ${r.input} | ${r.file} | ${PORTED[r.path] ? 'ported' : ''} |\n`
  }
}
writeFileSync(OUT, md)
const unknown = rows.filter((r) => r.guard === '?').length
console.log(`${rows.length} procedures, ${ported.length} ported, ${unknown} guards unresolved`)
