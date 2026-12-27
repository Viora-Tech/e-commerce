/**
 * Ask AI (`ai.assistant`) constants for api-rs, read from the TS tools themselves, so the Rust
 * side offers the model exactly what TS offers:
 *   - `src/procs/consts/askai.json`: every tool (read tools in TS's order, then the propose
 *     tools in registry order) with its description and the JSON schema the AI SDK sends
 *     (`asSchema(input).jsonSchema`), each read tool's permission, each propose tool's
 *     permission; and the assistant's instructions for every switch combination (language ×
 *     can propose × can query × can search), with the store name, today and page as markers
 *     (`\u0000S`, `\u0000T`, `\u0000P`) the Rust side replaces.
 *   - `src/procs/zod/askai_t_<tool>.json`: each tool's input as a zod program (`tools/zod.ts`),
 *     so Rust parses a tool call like the SDK's `safeParse` does.
 *
 *   cd packages/api && bun --no-env-file ../../apps/api-rs/tools/askai_gen.ts
 *
 * Nothing here calls a model, a database or the network (tools are built with a dummy env and
 * never run).
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const API = join(import.meta.dir, '../../../packages/api')
const AI = join(API, '../ai')
await import('../../../packages/api/src/routers/_app')
const { asSchema } = await import(Bun.resolveSync('ai', AI))
const ai = await import('../../../packages/ai/src/index')
const { storeTools } = await import('../../../packages/api/src/services/ai/store-tools')
const { stockTools } = await import('../../../packages/api/src/services/ai/stock-tools')
const { rateTools } = await import('../../../packages/api/src/services/ai/rate-tools')
const { readTools } = await import('../../../packages/api/src/services/ai/assistant/read-tools')
const { searchTools } = await import('../../../packages/api/src/services/ai/search-tool')
const { queryTools } = await import('../../../packages/api/src/services/ai/query-tool')
const { ACTIONS, READ_TOOL_PERMISSION } = await import('../../../packages/api/src/services/ai/assistant/registry')

const env = { db: null, store: { name: 'x', slug: 'x', currency: 'INR', timezone: 'Asia/Kolkata' }, now: () => new Date() } as never
const reads = {
  ...storeTools(env),
  ...stockTools(env),
  ...rateTools(env),
  ...readTools(env),
  ...searchTools(env, { readInbox: true }),
  ...queryTools(env, { readCustomers: true }),
} as Record<string, { description: string; input: unknown }>

const tools: { name: string; kind: 'read' | 'propose'; permission: string; description: string; inputSchema: unknown }[] = []
for (const [name, t] of Object.entries(reads)) {
  tools.push({ name, kind: 'read', permission: READ_TOOL_PERMISSION[name] as string, description: t.description, inputSchema: await asSchema(t.input).jsonSchema })
}
for (const a of Object.values(ACTIONS) as { tool: string; permission: string; description: string; input: unknown }[]) {
  tools.push({ name: a.tool, kind: 'propose', permission: a.permission, description: a.description, inputSchema: await asSchema(a.input).jsonSchema })
}

// Instructions: every combination of the switches, with markers for the three free texts.
const instructions: Record<string, string> = {}
for (const language of ['en', 'hi'] as const)
  for (const propose of [false, true])
    for (const canQuery of [false, true])
      for (const canSearch of [false, true]) {
        const key = `${language}|${propose ? 1 : 0}|${canQuery ? 1 : 0}|${canSearch ? 1 : 0}`
        instructions[key] = ai.assistantInstructions({
          storeName: '\u0000S',
          today: '\u0000T',
          language,
          page: '\u0000P',
          canPropose: propose ? ['proposeDiscount'] : [],
          canQuery,
          canSearch,
        })
      }

const root = join(import.meta.dir, '..')
mkdirSync(join(root, 'src/procs/consts'), { recursive: true })
writeFileSync(join(root, 'src/procs/consts/askai.json'), `${JSON.stringify({ tools, instructions, limits: ai.ASSISTANT_LIMITS })}\n`)
console.log(`askai.json: ${tools.length} tools, ${Object.keys(instructions).length} instruction sets`)

// Zod programs for each tool input (tools/zod.ts reads an exported schema from a module).
const dir = join(process.env.ZOD_INPUT_TMP ?? tmpdir(), 'api-rs-askai-gen')
mkdirSync(dir, { recursive: true })
const repo = join(import.meta.dir, '../../..').replaceAll('\\', '/')
let failed = 0
const FACTORY: Record<string, [string, string]> = {
  salesSummary: ['store-tools', 'storeTools'],
  topProducts: ['store-tools', 'storeTools'],
  pendingOrders: ['store-tools', 'storeTools'],
  abandonedCheckouts: ['store-tools', 'storeTools'],
  stockSummary: ['stock-tools', 'stockTools'],
  lowStock: ['stock-tools', 'stockTools'],
  slowMovers: ['stock-tools', 'stockTools'],
  orderRates: ['rate-tools', 'rateTools'],
  findProducts: ['assistant/read-tools', 'readTools'],
  productDetails: ['assistant/read-tools', 'readTools'],
  listCollections: ['assistant/read-tools', 'readTools'],
  orderDetails: ['assistant/read-tools', 'readTools'],
  storeSearch: ['search-tool', 'searchTools'],
  analyticsQuery: ['query-tool', 'queryTools'],
}
for (const t of tools) {
  const file = join(dir, `askai_t_${t.name}.ts`)
  const src =
    t.kind === 'read'
      ? `const env = { db: null, store: { name: 'x', slug: 'x', currency: 'INR', timezone: 'Asia/Kolkata' }, now: () => new Date() } as never
const m = (await import('${repo}/packages/api/src/services/ai/${FACTORY[t.name]?.[0]}')) as Record<string, (...a: unknown[]) => Record<string, { input: unknown }>>
export const S = (m['${FACTORY[t.name]?.[1]}'] as (...a: unknown[]) => Record<string, { input: unknown }>)(env, { readInbox: true, readCustomers: true })['${t.name}']?.input
`
      : `const { ACTIONS } = await import('${repo}/packages/api/src/services/ai/assistant/registry')
export const S = (Object.values(ACTIONS) as { tool: string; input: unknown }[]).find((a) => a.tool === '${t.name}')!.input
`
  writeFileSync(file, src)
  const r = Bun.spawnSync(['bun', '--no-env-file', join(import.meta.dir, 'zod.ts'), file.replaceAll('\\', '/'), 'S', `askai_t_${t.name}`], { cwd: API, stdout: 'pipe', stderr: 'pipe' })
  const out = `${r.stdout.toString()}${r.stderr.toString()}`.trim()
  if (r.exitCode !== 0) failed++
  console.log(`== ${t.name} (${r.exitCode})\n${out.split('\n').filter((l) => !/^default:/.test(l)).join('\n')}`)
}
if (failed) process.exitCode = 1
