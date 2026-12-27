/**
 * Writes apps/api-rs/docs/port-buckets.md: every procedure api-rs has not ported, in one bucket:
 *
 *   simple read     a read whose handler + the functions it calls (one level) are short and
 *                   touch only the database: the kit ports these mechanically
 *   shared service  a read that leans on a longer service (needs that service ported once)
 *   outside         a read that reaches past the database (HTTP, gateways, storage, AI, env)
 *   write           a change (tier 3 / 4): stays on TS this round
 *   needs owner     not a store procedure (sign-in, platform staff, public) or excluded
 *
 *   cd packages/api && bun ../../apps/api-rs/tools/buckets.ts [--json]
 *
 * Static and rough on purpose: it reads source text, it does not run anything.
 */
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { approvalKind, isReadPath, routerProcedures } from '../../../packages/api/src/mcp/action-catalogue'
import { appRouter } from '../../../packages/api/src/routers/_app'
import { PORTED } from './ported'

const ROOT = join(import.meta.dir, '../../..')
const ROUTERS = join(ROOT, 'packages/api/src/routers')
const OUT = join(import.meta.dir, '../docs/port-buckets.md')

function walk(dir: string, out: string[] = []): string[] {
  for (const f of readdirSync(dir)) {
    const p = join(dir, f)
    if (f === 'node_modules' || f.endsWith('.test.ts')) continue
    if (statSync(p).isDirectory()) walk(p, out)
    else if (f.endsWith('.ts')) out.push(p)
  }
  return out
}

const SOURCES = [
  ...walk(join(ROOT, 'packages/api/src/services')),
  ...walk(join(ROOT, 'packages/core/src')),
  ...walk(ROUTERS),
  // App plugins and the other packages services import from.
  ...readdirSync(join(ROOT, 'packages'))
    .filter((d) => !['api', 'core', 'ui', 'editor', 'editor-core', 'blocks'].includes(d) && existsSync(join(ROOT, 'packages', d, 'src')))
    .flatMap((d) => walk(join(ROOT, 'packages', d, 'src'))),
].map((p) => ({ p, src: readFileSync(p, 'utf8') }))

/** `export async function name(` … up to the next top-level declaration. */
export function bodyOf(name: string, prefer?: string): string | null {
  const re = new RegExp(`^(?:export )?(?:async )?function ${name}\\b|^(?:export )?const ${name} = (?:async )?\\(`, 'm')
  const order = prefer ? [...SOURCES.filter((x) => x.p.replace(/\\/g, '/').endsWith(prefer)), ...SOURCES] : SOURCES
  for (const { src } of order) {
    const m = re.exec(src)
    if (!m) continue
    const rest = src.slice(m.index)
    const end = rest.slice(1).search(/\n(?:export |function |async function |const |type |\/\*\*)/)
    return end < 0 ? rest : rest.slice(0, end + 1)
  }
  return null
}

const OUTSIDE =
  /\bfetch\(|https?:\/\/|Client\b|getRegistries|storeRegistries|installedStorage|process\.env|loadEnv|testConnection|\bquote|openai|anthropic|\bai\.|llm|sendEmail|sendMessage|\bs3\b|signedUrl|presign|webhook|wallet|\blabel\b|courierFor|providerFor|gatewayFor|redis|tracking\(/i

/** Router file and guard per procedure, from api-map.md. */
const MAP = new Map<string, { guard: string; file: string }>()
for (const line of readFileSync(join(import.meta.dir, '../docs/api-map.md'), 'utf8').split('\n')) {
  const m = /^\| \d+ \| `([^`]+)` \| \w+ \| ([^|]*) \| [^|]* \| ([^|]*) \|/.exec(line)
  if (m) MAP.set(m[1] as string, { guard: (m[2] as string).trim(), file: (m[3] as string).trim() })
}

/** The functions a body calls (ignoring builtins), then their bodies, `depth` levels down. */
export function reach(text: string, depth: number, seen = new Set<string>(), prefer?: string): string[] {
  if (depth === 0) return []
  const names = [...text.matchAll(/(?<![.\w])([a-z]\w+)\(/g)].map((m) => m[1] as string)
  const out: string[] = []
  for (const n of names) {
    if (seen.has(n) || SKIP.has(n)) continue
    seen.add(n)
    const b = bodyOf(n, prefer)
    if (!b) continue
    out.push(b, ...reach(b, depth - 1, seen))
  }
  return out
}
const SKIP = new Set(['await', 'async', 'if', 'for', 'while', 'return', 'function', 'switch', 'catch', 'can', 'and', 'or', 'eq', 'sql', 'desc', 'asc', 'inArray', 'isNull', 'isNotNull', 'count', 'sum', 'max', 'min', 'ilike', 'gte', 'lte', 'gt', 'lt', 'ne', 'not', 'exists', 'notExists', 'alias', 'program'])

export const isMain = import.meta.main
type Row = { path: string; bucket: string; why: string; lines: number; file: string }
const rows: Row[] = []
for (const { path, procedure } of routerProcedures(appRouter)) {
  if (PORTED[path]) continue
  const kind = approvalKind(path)
  const meta = MAP.get(path)
  const file = meta?.file ?? '?'
  const guard = meta?.guard ?? '?'
  const text = String((procedure as unknown as { '~orpc': { handler: unknown } })['~orpc'].handler)
  if (kind === null) {
    rows.push({ path, bucket: 'needs owner', why: 'people-only (sign-in, tokens, approvals)', lines: 0, file })
    continue
  }
  if (!isReadPath(path)) {
    rows.push({ path, bucket: 'write', why: kind === 'sensitive' ? 'money / destructive' : 'change', lines: 0, file })
    continue
  }
  if (!/^can|^canAny|^storeProcedure/.test(guard)) {
    rows.push({ path, bucket: 'needs owner', why: `guard ${guard}`, lines: 0, file })
    continue
  }
  const bodies = reach(text, 2)
  const all = [text, ...bodies].join('\n')
  const lines = all.split('\n').length
  const why = [...text.matchAll(/(?<![.\w])([a-z]\w+)\(/g)].map((m) => m[1] as string).filter((n) => !SKIP.has(n)).slice(0, 4).join(', ')
  if (OUTSIDE.test(all)) {
    rows.push({ path, bucket: 'outside', why: `${(OUTSIDE.exec(all)?.[0] ?? '').trim()} (${why})`, lines, file })
  } else if (lines <= 80) {
    rows.push({ path, bucket: 'simple read', why, lines, file })
  } else {
    rows.push({ path, bucket: 'shared service', why, lines, file })
  }
}

if (!isMain) {
  // imported by brief.ts
} else if (process.argv.includes('--json')) {
  console.log(JSON.stringify(rows))
} else {
  const order = ['simple read', 'shared service', 'outside', 'write', 'needs owner']
  const count = (b: string) => rows.filter((r) => r.bucket === b).length
  const md = [
    '# api-rs port buckets',
    '',
    `Generated by \`apps/api-rs/tools/buckets.ts\` (static read of the router and service source) on ${new Date().toISOString().slice(0, 10)}.`,
    `Not ported yet: ${rows.length} procedures. Rough on purpose: a "simple read" can still hide a`,
    'branch the parity sweep finds; anything unclear stays on TS (hand-back).',
    '',
    '| Bucket | Procedures | This round |',
    '| --- | ---: | --- |',
    ...order.map((b) => `| ${b} | ${count(b)} | ${b === 'simple read' || b === 'shared service' ? 'port' : 'stays on TS'} |`),
    '',
    ...order.flatMap((b) => [
      `## ${b} (${count(b)})`,
      '',
      '| Procedure | Router file | Lines read | Why |',
      '| --- | --- | ---: | --- |',
      ...rows
        .filter((r) => r.bucket === b)
        .sort((x, y) => x.path.localeCompare(y.path))
        .map((r) => `| \`${r.path}\` | ${r.file} | ${r.lines || ''} | ${r.why.replace(/\|/g, '/')} |`),
      '',
    ]),
  ].join('\n')
  writeFileSync(OUT, md)
  console.log(order.map((b) => `${b}: ${count(b)}`).join(', '))
}
void existsSync
