/**
 * Porting kit: drafts the Rust copy of a read procedure. Runs it once as the Waimers owner on
 * the parity copy (like sqlcall.ts), then prints a Rust function: the input read like its Zod
 * schema (In readers), every statement TS sent (cached queries, parameters noted), each select
 * aliased to the answer's keys when the column count lines up, and the answer's shape. A draft
 * to finish by hand, not finished code; statements that write are flagged (hand back).
 *   cd packages/api && bun ../../apps/api-rs/tools/gen.ts blog.blogs ['{"input":1}']
 */
import { createHmac, randomBytes } from 'node:crypto'
import { join } from 'node:path'
import { createMerchantAuth } from '../../../packages/auth/src/index'
import { procedureAt } from '../../../packages/api/src/mcp/action-catalogue'
import { z } from 'zod'
import { appRouter } from '../../../packages/api/src/routers/_app'
import postgresLib from '../../../packages/db/node_modules/postgres'
import { drizzle } from '../../../packages/db/node_modules/drizzle-orm/postgres-js'
import * as authSchema from '../../../packages/db/src/auth-schema'
import * as storeSchema from '../../../packages/db/src/schema'

const API_DIR = join(import.meta.dir, '../../../packages/api')
const { call } = await import(Bun.resolveSync('@orpc/server', API_DIR))
process.env.SETTINGS_SECRET ||= 'dev-only-settings-secret'
const URL = process.env.PARITY_DB ?? 'postgres://app:app@localhost:5432/commerce_apirs'
const OWNER = process.env.PARITY_OWNER_DB ?? 'postgres://postgres:postgres@localhost:5432/commerce_apirs'
process.env.DATABASE_URL ||= URL
process.env.DATABASE_URL_OWNER ||= OWNER
process.env.REDIS_URL ||= 'redis://127.0.0.1:6379'
const SECRET = 'api-rs-sqlcall-secret-0123456789abcdef'
const [path, arg] = [process.argv[2] as string, process.argv[3]]
const seen: { q: string; p: unknown[] }[] = []
let logging = false
const client = postgresLib(URL, {
  max: 2,
  debug: (_c: number, q: string, p: unknown[]) => {
    if (logging) seen.push({ q, p })
  },
})
const db = Object.assign(drizzle(client, { schema: { ...storeSchema, ...authSchema }, casing: 'snake_case' }), { $client: client })
const owner = postgresLib(OWNER, { max: 1 })
const [st] = await owner`select id, organization_id from store where slug = ${process.env.STORE_SLUG ?? 'waimers'}`
const [own] = await owner`select user_id from member where organization_id = ${st?.organization_id} and role = 'owner' limit 1`
const token = randomBytes(24).toString('base64url')
const id = `sqlcall_${randomBytes(8).toString('hex')}`
await owner`insert into session (id, expires_at, token, user_id, active_organization_id)
  values (${id}, now() + interval '7 days' - interval '1 hour', ${token}, ${own?.user_id}, ${st?.organization_id})`
const auth = createMerchantAuth({ db: db as never, baseURL: 'http://localhost:3200', secret: SECRET, sendOtp: async () => undefined })
const headers = new Headers({
  cookie: `better-auth.session_token=${encodeURIComponent(`${token}.${createHmac('sha256', SECRET).update(token).digest('base64')}`)}`,
})

const GUARD = /pg_catalog\.pg_type|from "session"|from "user" where|resolve_store_for_organization|set_config\('app\.|role_permission|from "store_member"|from "member"|store_plan|from "role"/

/** Top-level comma split of a select list (outside parentheses and quotes). */
function splitTop(s: string): string[] {
  const out: string[] = []
  let depth = 0
  let q: string | null = null
  let cur = ''
  for (const ch of s) {
    if (q) {
      if (ch === q) q = null
    } else if (ch === '"' || ch === "'") q = ch
    else if (ch === '(') depth++
    else if (ch === ')') depth--
    else if (ch === ',' && depth === 0) {
      out.push(cur.trim())
      cur = ''
      continue
    }
    cur += ch
  }
  if (cur.trim()) out.push(cur.trim())
  return out
}

/** The select list and the rest, for a top-level `select ... from`. */
function selectParts(q: string): { cols: string[]; rest: string } | null {
  if (!/^\s*select /i.test(q)) return null
  let depth = 0
  let quote: string | null = null
  for (let i = 0; i < q.length; i++) {
    const ch = q[i] as string
    if (quote) {
      if (ch === quote) quote = null
      continue
    }
    if (ch === '"' || ch === "'") quote = ch
    else if (ch === '(') depth++
    else if (ch === ')') depth--
    else if (depth === 0 && /^ from /i.test(q.slice(i, i + 6)))
      return { cols: splitTop(q.slice(q.search(/select /i) + 7, i)), rest: q.slice(i) }
  }
  return { cols: splitTop(q.replace(/^\s*select /i, '')), rest: '' }
}

function keysOf(out: unknown): string[] {
  const first = Array.isArray(out) ? out[0] : (out as { items?: unknown[] })?.items?.[0] ?? out
  return first && typeof first === 'object' && !Array.isArray(first) ? Object.keys(first) : []
}

const snake = path.split('.').at(-1)?.replace(/([A-Z])/g, '_$1').toLowerCase()

function inputCode(schema: z.ZodType | undefined): string[] {
  if (!schema) return ['    let _ = i;']
  let js: { type?: string; properties?: Record<string, Record<string, unknown>>; required?: string[] }
  try {
    js = z.toJSONSchema(schema, { unrepresentable: 'any', io: 'input' }) as typeof js
  } catch {
    return ['    // input schema not representable: read it by hand', '    i.object(false)?;']
  }
  const props = js.properties ?? {}
  const req = new Set(js.required ?? [])
  // `z.object({...})` refuses no input even when every key has a default; only `.optional()` takes it.
  const lines = [`    i.object(false)?; // true only if the schema is .optional()`]
  for (const [k, p] of Object.entries(props)) {
    const opt = req.has(k) ? '' : 'opt_'
    const v = k.replace(/([A-Z])/g, '_$1').toLowerCase()
    const t = p.type as string | undefined
    const dflt = p.default !== undefined ? ` // default ${JSON.stringify(p.default)}` : ''
    if (t === 'string' && p.format === 'uuid') lines.push(`    let ${v} = i.${opt}uuid("${k}")?;${dflt}`)
    else if (t === 'string' && Array.isArray(p.enum)) lines.push(`    let ${v} = i.opt_enum("${k}", &[${(p.enum as string[]).map((e) => `"${e}"`).join(', ')}])?;${dflt}${req.has(k) ? ' // required' : ''}`)
    else if (t === 'string' && p.format === 'date-time') lines.push(`    let ${v} = i.opt_iso("${k}")?;${dflt}`)
    else if (t === 'string') lines.push(`    let ${v} = i.opt_str("${k}", ${p.minLength ?? 0}, ${p.maxLength ?? 'usize::MAX'})?; // trim? check the schema${dflt}${req.has(k) ? ' // required' : ''}`)
    else if (t === 'integer' || t === 'number') lines.push(`    let ${v} = i.opt_int("${k}", ${p.minimum ?? 'i64::MIN / 2'}, ${p.maximum ?? 'i64::MAX / 2'})?;${t === 'number' ? ' // number, not int: check' : ''}${dflt}`)
    else if (t === 'boolean') lines.push(`    let ${v} = i.opt_bool("${k}")?;${dflt}`)
    else if (t === 'array') lines.push(`    let ${v} = i.opt_arr("${k}", ${p.minItems ?? 0}, ${p.maxItems ?? 'usize::MAX'}, /* item */ ${JSON.stringify(p.items).slice(0, 80)})?;${dflt}`)
    else lines.push(`    // ${k}: ${JSON.stringify(p).slice(0, 160)}`)
  }
  return lines
}

try {
  const proc = procedureAt(appRouter, path)
  if (!proc) throw new Error(`no procedure ${path}`)
  logging = true
  const out = await call(proc, arg ? JSON.parse(arg) : undefined, {
    context: { db, auth, headers, visitors: { live: async () => 0, daily: async (_s: string, d: string[]) => d.map(() => 0) }, notifications: { add: async () => undefined } },
    path: path.split('.'),
  } as never)
  logging = false
  const own = seen.filter(({ q }) => !/^(begin|commit|rollback)/i.test(q) && !GUARD.test(q))
  const keys = keysOf(out)
  const handler = String((proc as unknown as { '~orpc': { handler: unknown } })['~orpc'].handler)
  const lines = [
    `/// \`${path}\` (draft from tools/gen.ts: finish by hand, then parity).`,
    `/// TS: ${handler.replace(/\s+/g, ' ').slice(0, 300)}`,
    `pub async fn ${snake}(ctx: &Ctx<'_>, i: In) -> R<V> {`,
    ...inputCode((proc as unknown as { '~orpc': { inputSchema?: z.ZodType } })['~orpc'].inputSchema),
  ]
  own.forEach(({ q, p }, n) => {
    if (/^\s*(insert|update|delete)\b/i.test(q)) lines.push(`    // WRITES (hand back when this would run): ${q.replace(/\s+/g, ' ').slice(0, 200)}`)
    const parts = selectParts(q)
    let sql = q.replace(/\s+/g, ' ').trim()
    if (parts && parts.cols.length === keys.length && keys.length > 0) {
      sql = `select ${parts.cols.map((c, i) => `${c} as "${keys[i]}"`).join(', ')}${parts.rest}`.replace(/\s+/g, ' ')
    }
    lines.push(`    // params: ${JSON.stringify(p).slice(0, 200)}`)
    lines.push(`    let r${n} = super::kit::rows(ctx, r#"${sql}"#, &[]).await?;`)
  })
  lines.push(`    // answer (${Array.isArray(out) ? `array of ${(out as unknown[]).length}` : typeof out}): ${JSON.stringify(out).slice(0, 400)}`)
  lines.push('    todo!()', '}')
  console.log(lines.join('\n'))
} finally {
  await owner`delete from session where id = ${id}`
  await owner.end()
  await client.end()
}
