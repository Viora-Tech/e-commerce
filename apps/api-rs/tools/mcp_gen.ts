/**
 * Writes apps/api-rs/src/next_routes/mcp.json: what the store's MCP server
 * (`/api/mcp/<store>`, packages/api/src/mcp) lists and describes, read from the TS code itself,
 * so api-rs answers `tools/list` and `describeAction` byte for byte like TS:
 *   - `reads`: every read tool in `readToolsFor`'s order (store, stock, rate, read, query tools)
 *     with its permission, description and `z.toJSONSchema(input, { io: 'input',
 *     unrepresentable: 'any' })`; then `customerDetails`.
 *   - `actions`: the change tools (`ACTIONS`) as `listMcpTools` words them.
 *   - `adminTools`: `adminActionTools` with changes on and off.
 *   - `catalogue`: every procedure `searchActions` / `describeAction` / `runAction` reach
 *     (`adminActionCatalogue`): path, kind, area, name, description, `sensitiveNote`, the input
 *     as JSON Schema, the words `search` matches, and its place in `localeCompare` order.
 *   - the tables `exclusionReason` reads for a path that is not in the catalogue, the read
 *     labels, the instructions (store name as `\u0000S`), the protocol versions and the brand.
 *
 *   cd apps/api-rs/tools && PARCELS_WT=<this checkout> PARCELS_SPA=<installed checkout> \
 *     bun --no-env-file --preload ./v1_db/preload.ts ./mcp_gen.ts [--check]
 *
 * Nothing here touches a database or the network (tools are built with a dummy env, never run).
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const SPA = process.env.PARCELS_SPA ?? ''
const { z } = await import(Bun.resolveSync('zod', join(SPA, 'packages/api')))
await import('../../../packages/api/src/routers/_app')
const { siteConfig } = await import('../../../packages/config/src/site')
const { API_AREAS } = await import('../../../packages/core/src/index')
const tools = await import('../../../packages/api/src/mcp/tools')
const cat = await import('../../../packages/api/src/mcp/action-catalogue')
const areas = await import('../../../packages/api/src/mcp/action-areas')
const { appRouter } = await import('../../../packages/api/src/routers/_app')
const { READ_TOOL_PERMISSION, ACTIONS } = await import('../../../packages/api/src/services/ai/assistant/registry')

const schema = (s: unknown) => z.toJSONSchema(s as never, { io: 'input', unrepresentable: 'any' })

// Every permission the grant could hold, so `listMcpTools` lists every tool.
const ALL = [...new Set([...Object.values(READ_TOOL_PERMISSION), ...Object.values(ACTIONS).map((a) => (a as { permission: string }).permission), 'customers.read'])]
const principal = { grantId: 'g', kind: 'token', name: 'n', storeId: 's', storeSlug: 's', organizationId: 'o', userId: 'u', email: 'e', userName: 'u', scopes: {}, permissions: ALL }
const store = { name: 'x', slug: 'x', currency: 'INR', timezone: 'Asia/Kolkata' }
const toolEnv = { db: null, store, now: () => new Date(), taint: { flagged: false, proposals: 0 } } as never
const listOf = (allowChanges: boolean, perms: string[] = ALL) =>
  tools.listMcpTools({ db: null as never, principal: { ...principal, permissions: perms } as never, settings: { allowChanges, readCustomers: true }, now: () => new Date() }, toolEnv)

const on = listOf(true)
const off = listOf(false)
const readNames = off.filter((t) => t.readOnly && !['searchActions', 'describeAction'].includes(t.name)).map((t) => t.name)
// queryTools words analyticsQuery the same with and without customer names: checked here.
const noCustomers = listOf(false, ALL.filter((p) => p !== 'customers.read'))
for (const t of noCustomers) {
  const same = off.find((x) => x.name === t.name)
  if (same && (same.description !== t.description || JSON.stringify(schema(same.input)) !== JSON.stringify(schema(t.input))))
    throw new Error(`${t.name} differs with customers.read`)
}
const byName = new Map(on.map((t) => [t.name, t]))
const entry = (t: { name: string; description: string; input: unknown }) => ({ name: t.name, description: t.description, inputSchema: schema(t.input) })
const reads = readNames.filter((n) => n !== 'customerDetails').map((n) => ({ ...entry(byName.get(n) as never), permission: READ_TOOL_PERMISSION[n] }))
const customerDetails = entry(byName.get('customerDetails') as never)
const actions = (Object.values(ACTIONS) as { tool: string; permission: string }[]).map((a) => ({ ...entry(byName.get(a.tool) as never), permission: a.permission }))
const adminNames = ['searchActions', 'describeAction', 'runAction']
const adminTools = {
  on: adminNames.map((n) => entry(on.find((t) => t.name === n) as never)),
  off: adminNames.map((n) => entry(off.find((t) => t.name === n) as never)),
}
// The order listMcpTools uses must be reads, changes, admin tools: checked against TS itself.
const expected = [...reads.map((r) => r.name), 'customerDetails', ...actions.map((a) => a.name), ...adminNames]
if (JSON.stringify(on.map((t) => t.name)) !== JSON.stringify(expected)) throw new Error(`unexpected tools/list order: ${on.map((t) => t.name)}`)

// The catalogue, walked like adminActionCatalogue.
const words = (text: string) => text.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean)
const accepts = (input: unknown, value: unknown): boolean | null => {
  if (!input) return true
  try {
    return (input as { safeParse: (v: unknown) => { success: boolean } }).safeParse(value).success
  } catch {
    return null
  }
}
const catalogue: Record<string, unknown>[] = []
for (const { path, procedure } of cat.routerProcedures(appRouter)) {
  const kind = cat.classifyAction(path)
  const area = cat.areaOf(path)
  if (!kind || !area) continue
  const name = cat.humanName(path)
  const description = cat.describePath(path)
  const input = (procedure as { '~orpc': { inputSchema?: unknown } })['~orpc'].inputSchema
  catalogue.push({
    path,
    kind,
    area,
    name,
    description,
    sensitive: cat.sensitiveNote(path),
    inputSchema: input ? schema(input) : null,
    // runAction parses the input before the procedure runs (and before its permission check):
    // whether no input and `{}` pass, null when zod cannot tell synchronously.
    acceptsUndefined: accepts(input, undefined),
    acceptsEmpty: accepts(input, {}),
    words: words(`${path.replace(/([a-z])([A-Z])/g, '$1 $2')} ${name}`).join(' '),
    about: description.toLowerCase(),
  })
}
const ranked = catalogue.map((e) => e.path as string).sort((a, b) => a.localeCompare(b))
const rank = new Map(ranked.map((p, i) => [p, i]))
for (const e of catalogue) e.rank = rank.get(e.path as string)

// exclusionReason's tables (module-private in TS): read back through its own answers.
const src = readFileSync(join(import.meta.dir, '../../../packages/api/src/mcp/action-catalogue.ts'), 'utf8')
const tableKeys = (name: string): string[] => {
  const m = src.match(new RegExp(`const ${name}: Record<string, [^>]+> = \\{([\\s\\S]*?)\\n\\}`))
  if (!m) throw new Error(`no table ${name}`)
  return [...(m[1] as string).matchAll(/^\s+'?([A-Za-z0-9_.]+)'?:/gm)].map((x) => x[1] as string)
}
const excludedNamespaces = Object.fromEntries(tableKeys('EXCLUDED_NAMESPACES').map((ns) => [ns, cat.exclusionReason(`${ns}.x`)]))
const excludedPaths = Object.fromEntries(tableKeys('EXCLUDED_PATHS').map((p) => [p, cat.exclusionReason(p)]))
for (const [k, v] of [...Object.entries(excludedNamespaces), ...Object.entries(excludedPaths)]) if (typeof v !== 'string') throw new Error(`table key ${k} read wrong`)

const serverSrc = readFileSync(join(import.meta.dir, '../../../packages/api/src/mcp/server.ts'), 'utf8')
const tpl = serverSrc.match(/const INSTRUCTIONS = \(storeName: string\) =>\n\s+`([^`]+)`/)?.[1]
if (!tpl) throw new Error('no INSTRUCTIONS')
const brand = siteConfig.brand.name
const instructionsText = tpl.replaceAll('${siteConfig.brand.name}', brand).replaceAll('${storeName}', '\u0000S')
if (instructionsText.includes('${')) throw new Error('INSTRUCTIONS has a placeholder this tool does not know')
const versions = serverSrc.match(/const MCP_PROTOCOL_VERSIONS = \[([^\]]+)\]/)?.[1]?.match(/'[^']+'/g)?.map((s) => s.slice(1, -1))
if (!versions?.length) throw new Error('no MCP_PROTOCOL_VERSIONS')
const labelsSrc = src && readFileSync(join(import.meta.dir, '../../../packages/api/src/mcp/tools.ts'), 'utf8').match(/const READ_LABELS: Record<string, string> = \{([\s\S]*?)\n\}/)?.[1]
if (!labelsSrc) throw new Error('no READ_LABELS')
const readLabels = Object.fromEntries([...labelsSrc.matchAll(/^\s+(\w+): '([^']*)',?$/gm)].map((m) => [m[1], m[2]]))

const out = {
  brand,
  protocolVersions: versions,
  instructions: instructionsText,
  apiAreas: API_AREAS,
  reads,
  customerDetails,
  actions,
  adminTools,
  readLabels,
  excludedNamespaces,
  excludedPaths,
  namespaceArea: areas.NAMESPACE_AREA,
  pathArea: areas.PATH_AREA,
  catalogue,
}
const file = join(import.meta.dir, '../src/next_routes/mcp.json')
const text = `${JSON.stringify(out)}\n`
if (process.argv.includes('--check')) {
  const now = readFileSync(file, 'utf8')
  if (now !== text) {
    console.error('mcp.json is out of date: run tools/mcp_gen.ts')
    process.exit(1)
  }
  console.log('mcp.json is up to date')
} else {
  writeFileSync(file, text)
  console.log(`mcp.json: ${reads.length} reads, ${actions.length} change tools, ${catalogue.length} catalogue entries, ${(text.length / 1024).toFixed(0)} KiB`)
}
process.exit(0)
