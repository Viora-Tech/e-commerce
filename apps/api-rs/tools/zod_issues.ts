/**
 * Issue programs for procedure INPUTS: for every procedure api-rs names (a quoted `area.name`
 * in `src/**\/*.rs` that is a procedure of the app router) this walks its `.input()` schema into
 * a small JSON program that `src/zissues.rs` runs to give the exact `issues` oRPC sends with its
 * 400 "Input validation failed" (zod 4.6 `~standard.validate`, finalized issues in zod's key
 * order and English messages). Writes `src/zissues/programs.json` (path -> program).
 *
 *   cd packages/api && bun --no-env-file ../../apps/api-rs/tools/zod_issues.ts
 *   (a worktree without node_modules: add `--preload ../../apps/api-rs/tools/wt_resolve.ts`
 *    with WT=<worktree> MAIN=<main checkout>)
 *
 * A schema part this cannot copy exactly (an unknown transform feeding a check, superRefine, a
 * non-constant error message, a regex Rust reads differently, a middleware that runs before the
 * input check and that Rust does not copy, an `also` permission that reads the raw input...)
 * leaves the procedure out: a Rust handler that refuses its input keeps handing back to TS.
 * `tools/zod_issues_parity.ts` proves the programs against the real schemas.
 */
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

type Node = Record<string, unknown>
type Def = Record<string, unknown> & { type?: string; checks?: Z[]; error?: unknown }
type Z = {
  _zod: {
    def: Def
    traits: Set<string>
    optin?: string
    optout?: string
    check?: unknown
    values?: Set<unknown>
  }
}

const ROOT = join(import.meta.dir, '../../..').replaceAll('\\', '/')
// The package index first: loading `routers/_app` on its own trips a circular import.
await import(`${ROOT}/packages/api/src/index`)
const { appRouter } = (await import(`${ROOT}/packages/api/src/routers/_app`)) as {
  appRouter: unknown
}
const { procedureAt } = (await import(`${ROOT}/packages/api/src/mcp/action-catalogue`)) as {
  procedureAt: (r: unknown, p: string) => unknown
}
const procs = (await import(`${ROOT}/packages/api/src/procedures`)) as Record<
  string,
  { '~orpc': { middlewares: unknown[] } }
>
const storeMod = (await import(`${ROOT}/packages/api/src/procedures/store`)) as Record<
  string,
  unknown
>
const { z } = (await import(Bun.resolveSync('zod', `${ROOT}/packages/api/`))) as {
  z: Record<string, (...a: unknown[]) => Z & Record<string, (...a: unknown[]) => Z>>
}
const core = (await import(Bun.resolveSync('zod/v4/core', `${ROOT}/packages/api/`))) as {
  util: { getEnumValues: (e: unknown) => unknown[] }
}

const norm = (s: string) => s.replace(/\s+/g, '')

/**
 * Middlewares Rust copies before a handler runs (main.rs: session, membership, permission,
 * approval queue, step-up; ba/*: session or none): the procedure log, the session middlewares
 * and the store ones, by their source text (every `can(...)` makes its own closure of one text).
 */
const BASE_MW = new Set<string>()
for (const p of [
  procs.base,
  procs.protectedProcedure,
  procs.platformProcedure,
  storeMod.storeProcedure,
  storeMod.storeProcedureDetached,
  storeMod.memberProcedure,
]) {
  for (const m of (p as { '~orpc'?: { middlewares?: unknown[] } } | undefined)?.['~orpc']
    ?.middlewares ?? [])
    BASE_MW.add(norm(String(m)))
}

/**
 * Procedures defined with `can`/`canAny`/`canDetached` given an `also` (a second argument): it
 * reads the raw input before zod does, so those keep handing back. The router sources give the
 * keys per file; the file's exported routers then give those procedures, known by their handler
 * function (the app router's copies share it).
 */
async function alsoHandlers(): Promise<Set<unknown>> {
  const byFile = new Map<string, Set<string>>()
  const args = (src: string, open: number): string => {
    let depth = 0
    for (let i = open; i < src.length; i++) {
      if (src[i] === '(') depth++
      else if (src[i] === ')' && --depth === 0) return src.slice(open + 1, i)
    }
    return ''
  }
  const topComma = (a: string) => {
    let depth = 0
    for (const ch of a) {
      if ('([{'.includes(ch)) depth++
      else if (')]}'.includes(ch)) depth--
      else if (ch === ',' && depth === 0) return true
    }
    return false
  }
  const walk = (dir: string) => {
    for (const f of readdirSync(dir)) {
      const p = join(dir, f)
      if (statSync(p).isDirectory()) walk(p)
      else if (p.endsWith('.ts') && !p.endsWith('.test.ts')) {
        const src = readFileSync(p, 'utf8')
        const out = new Set<string>()
        byFile.set(p, out)
        const aliases: string[] = []
        for (const m of src.matchAll(/\b(can|canAny|canDetached)\(/g)) {
          const a = args(src, (m.index ?? 0) + m[0].length - 1)
            .trim()
            .replace(/,$/, '')
          if (!topComma(a)) continue
          const before = src.slice(Math.max(0, (m.index ?? 0) - 200), m.index)
          const key = before.match(/(\w+)\s*:\s*$/)
          const alias = before.match(
            /(?:const|function)\s+(\w+)\s*(?:=\s*)?\([^)]*\)\s*(?:=>\s*)?\{?\s*(?:return\s+)?$/,
          )
          if (key) out.add(key[1] as string)
          else if (alias) aliases.push(alias[1] as string)
          else out.add(`?${p}`)
        }
        for (const a of aliases)
          for (const m of src.matchAll(new RegExp(`(\\w+)\\s*:\\s*${a}\\(`, 'g')))
            out.add(m[1] as string)
      }
    }
  }
  walk(`${ROOT}/packages/api/src/routers`)
  const handlers = new Set<unknown>()
  const unreached: string[] = []
  for (const [file, keys] of byFile) {
    if (!keys.size) continue
    const loose = [...keys].filter((k) => k.startsWith('?'))
    if (loose.length)
      throw new Error(`also-needs call with no key found in ${file}: read it by hand`)
    const mod = (await import(file)) as Record<string, unknown>
    const seenObj = new Set<unknown>()
    const visit = (node: unknown, key: string, depth: number) => {
      if (!node || typeof node !== 'object' || seenObj.has(node) || depth > 6) return
      seenObj.add(node)
      const o = (node as { '~orpc'?: { handler?: unknown } })['~orpc']
      if (o && 'handler' in o) {
        if (keys.has(key)) handlers.add(o.handler)
        return
      }
      for (const [k, v] of Object.entries(node)) visit(v, k, depth + 1)
    }
    for (const [k, v] of Object.entries(mod)) visit(v, k, 0)
    const found = [...keys].filter((k) =>
      [...seenObj].some(
        (n) =>
          n &&
          typeof n === 'object' &&
          k in (n as object) &&
          (n as Record<string, { '~orpc'?: { handler?: unknown } }>)[k]?.['~orpc']?.handler !==
            undefined,
      ),
    )
    if (found.length !== keys.size) {
      // a key the file's exports do not reach (an unexported router, or a name that is not a procedure)
      const miss = [...keys].filter((k) => !found.includes(k))
      if (process.env.ZISSUES_DEBUG)
        console.log(`also keys not reached in ${file}: ${miss.join(', ')}`)
      unreached.push(...miss.map((k) => `${file}:${k}`))
    }
  }
  if (unreached.length)
    console.log(`also keys whose procedure was not reached (check): ${unreached.join(' ')}`)
  return handlers
}
const ALSO = await alsoHandlers()

/** Procedure paths api-rs names: quoted `a.b` / `a.b.c` strings in its Rust sources. */
function rustPaths(): string[] {
  const out = new Set<string>()
  const walk = (dir: string) => {
    for (const f of readdirSync(dir)) {
      const p = join(dir, f)
      if (statSync(p).isDirectory()) walk(p)
      else if (p.endsWith('.rs'))
        for (const m of readFileSync(p, 'utf8').matchAll(
          /"([a-z][A-Za-z0-9]*(?:\.[a-zA-Z][A-Za-z0-9]*)+)"/g,
        ))
          out.add(m[1] as string)
    }
  }
  walk(`${ROOT}/apps/api-rs/src`)
  // areas Rust routes by prefix (`path.starts_with("reauth.")`): every procedure under them
  const prefixes = new Set<string>()
  const scan = (dir: string) => {
    for (const f of readdirSync(dir)) {
      const p = join(dir, f)
      if (statSync(p).isDirectory()) scan(p)
      else if (p.endsWith('.rs'))
        for (const m of readFileSync(p, 'utf8').matchAll(
          /(?:starts_with|strip_prefix)\("([a-z][A-Za-z0-9]*\.)"\)/g,
        ))
          prefixes.add(m[1] as string)
    }
  }
  scan(`${ROOT}/apps/api-rs/src`)
  const tree = (node: unknown, at: string[]) => {
    if (!node || typeof node !== 'object') return
    if ('~orpc' in node && 'handler' in ((node as { '~orpc': object })['~orpc'] ?? {})) {
      const path = at.join('.')
      if ([...prefixes].some((x) => path.startsWith(x))) out.add(path)
      return
    }
    for (const [k, v] of Object.entries(node)) tree(v, [...at, k])
  }
  tree(appRouter, [])
  return [...out].sort()
}

class Unsupported extends Error {}
const no = (why: string): never => {
  throw new Unsupported(why)
}

/** A constant error message (`'text'`, `{ error: 'text' }`, `{ message: 'text' }`), else unsupported. */
function errOf(fn: unknown): string | undefined {
  if (fn === undefined) return undefined
  if (typeof fn !== 'function') return no('error param')
  const src = norm(String(fn))
  if (src !== '()=>params' && src !== '()=>params.error')
    return no(`error function ${src.slice(0, 80)}`)
  const v = (fn as () => unknown)()
  if (typeof v === 'string') return v
  if (v && typeof v === 'object' && typeof (v as { message?: unknown }).message === 'string')
    return (v as { message: string }).message
  return no('error value')
}

// ---------------------------------------------------------------- JS regex -> Rust regex

const JS_SPACE =
  '\\t\\n\\x0B\\x0C\\r \\u{A0}\\u{1680}\\u{2000}-\\u{200A}\\u{2028}\\u{2029}\\u{202F}\\u{205F}\\u{3000}\\u{FEFF}'
/**
 * A JS regex as Rust's `regex` crate reads it the same way: `\d \w \s .` spelled out as JS means
 * them, flags `i` (as `(?i)`) and `u`/`g`/`y` only; lookaround, back-references, `\p`, `\c`,
 * `[^]` and other exotica are unsupported. `astral`: true when the pattern has no `u` flag (JS
 * then reads UTF-16 units: Rust hands back for input with characters past U+FFFF).
 */
function rustRegex(re: RegExp): { rx: string; astral: boolean } {
  const flags = re.flags.replace(/[gyd]/g, '')
  if (!/^[iu]*$/.test(flags)) no(`regex flags ${re.flags}`)
  const s = re.source
  let out = ''
  let i = 0
  let inClass = false
  const hex = (h: string) => `\\u{${h}}`
  while (i < s.length) {
    const c = s[i] as string
    if (c === '\\') {
      const n = s[i + 1]
      if (n === undefined) no('regex trailing backslash')
      i += 2
      if (n === 'd') out += inClass ? '0-9' : '[0-9]'
      else if (n === 'w') out += inClass ? 'A-Za-z0-9_' : '[A-Za-z0-9_]'
      else if (n === 's') out += inClass ? JS_SPACE : `[${JS_SPACE}]`
      else if (n === 'D' || n === 'W' || n === 'S') {
        if (inClass) no('negated class escape inside a class')
        out += n === 'D' ? '[^0-9]' : n === 'W' ? '[^A-Za-z0-9_]' : `[^${JS_SPACE}]`
      } else if (n === 'b' || n === 'B') {
        if (inClass) no('\\b in a class')
        out += n === 'b' ? '(?-u:\\b)' : '(?-u:\\B)'
      } else if (n === 'u') {
        const h = s.slice(i, i + 4)
        if (!/^[0-9a-fA-F]{4}$/.test(h)) no('regex \\u')
        out += hex(h)
        i += 4
      } else if (n === 'x') {
        const h = s.slice(i, i + 2)
        if (!/^[0-9a-fA-F]{2}$/.test(h)) no('regex \\x')
        out += `\\x${h}`
        i += 2
      } else if ('tnrfv'.includes(n as string)) out += `\\${n}`
      else if (n === '0' && !/[0-9]/.test(s[i] ?? '')) out += '\\x00'
      else if (/[0-9]/.test(n as string)) no('regex back-reference')
      else if (/[pPckK]/.test(n as string)) no(`regex \\${n}`)
      else if (/[A-Za-z]/.test(n as string)) no(`regex \\${n}`)
      else if (n === '/') out += '/'
      else out += `\\${n}`
      continue
    }
    if (inClass) {
      if (c === ']') inClass = false
      if (c === '[' || c === '&' || c === '~') out += `\\${c}`
      else out += c
      i++
      continue
    }
    if (c === '[') {
      if (s[i + 1] === ']' || (s[i + 1] === '^' && s[i + 2] === ']')) no('empty regex class')
      inClass = true
      out += '['
      i++
      if (s[i] === '^') {
        out += '^'
        i++
      }
      continue
    }
    if (c === '(' && s[i + 1] === '?') {
      const t = s.slice(i, i + 4)
      if (t.startsWith('(?:')) {
        out += '(?:'
        i += 3
        continue
      }
      if (/^\(\?<[A-Za-z]/.test(t)) {
        out += '(?<'
        i += 3
        continue
      }
      no('regex lookaround')
    }
    if (c === '.') {
      out += '[^\\n\\r\\u{2028}\\u{2029}]'
      i++
      continue
    }
    out += c
    i++
  }
  const rx = flags.includes('i') ? `(?i)${out}` : out
  return { rx, astral: !flags.includes('u') }
}

// ---------------------------------------------------------------- refine predicates (as zod.ts)

const zodEmailRe = (z.string() as unknown as { email: () => Z }).email()._zod.def.checks?.[0]?._zod
  .def.pattern as RegExp | undefined
function regexConstant(name: string): RegExp | null {
  const found = new Set<string>()
  const glob = new Bun.Glob('**/src/**/*.ts')
  const root = `${ROOT}/packages`
  let first: RegExp | null = null
  for (const f of glob.scanSync(root)) {
    if (f.includes('node_modules')) continue
    const src = readFileSync(join(root, f), 'utf8')
    for (const m of src.matchAll(
      new RegExp(`^(?:export )?const ${name} = /(.+)/([a-z]*)$`, 'gm'),
    )) {
      found.add(`${m[1]}/${m[2]}`)
      first ??= new RegExp(m[1] as string, m[2] as string)
    }
  }
  return found.size === 1 ? first : null
}
/** `(s) => s.a > 0 && s.kind !== 'x'` as the expression tree `zparse::eval` reads, else null. */
function predicate(src: string): Node | null {
  const inline: (RegExp | null)[] = []
  const m = src
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/z\.string\(\)\.email\(\)\.safeParse\(([\w.]+)\)\.success/g, '__email__($1)')
    .replace(
      /\/((?:\\.|[^/\\])+)\/([a-z]*)\.test\(/g,
      (_, re: string, flags: string) => `__re${inline.push(new RegExp(re, flags)) - 1}__.test(`,
    )
    .match(/^\(?(\w+)\)? => (.+)$/)
  if (!m) return null
  const param = m[1] as string
  const toks =
    (m[2] as string).match(/'[^']*'|"[^"]*"|===|!==|>=|<=|&&|\|\||[()!<>]|[\w.$]+/g) ?? []
  if (toks.join('').replace(/\s/g, '') !== (m[2] as string).replace(/\s/g, '')) return null
  let i = 0
  const peek = () => toks[i]
  const atom = (): Node | null => {
    const t = toks[i++]
    if (t === undefined) return null
    if (t === '(') {
      const e = or()
      if (toks[i++] !== ')') return null
      return e
    }
    if (t === '!') {
      const a = atom()
      return a ? { op: 'not', a } : null
    }
    if (/^'.*'$|^".*"$/.test(t)) return { lit: t.slice(1, -1) }
    if (/^-?\d+(\.\d+)?$/.test(t.replace(/_/g, ''))) return { lit: Number(t.replace(/_/g, '')) }
    if (t === 'true' || t === 'false') return { lit: t === 'true' }
    if (t === 'null') return { lit: null }
    const lit = /^__re(\d+)__\.test$/.exec(t)
    const test =
      t === '__email__'
        ? (zodEmailRe ?? null)
        : lit
          ? inline[Number(lit[1])]
          : /^\w+\.test$/.test(t)
            ? regexConstant(t.slice(0, -5))
            : undefined
    if (test !== undefined) {
      if (test === null || toks[i++] !== '(') return null
      const a = atom()
      if (!a || !('path' in a) || toks[i++] !== ')') return null
      const r = rustRegex(test)
      return { op: 'test', re: r.rx, astral: r.astral, a }
    }
    if (t === param) return { path: [] }
    if (t.startsWith(`${param}.`)) return { path: t.slice(param.length + 1).split('.') }
    return null
  }
  const cmp = (): Node | null => {
    const a = atom()
    const o = peek()
    if (a && o && ['===', '!==', '>', '>=', '<', '<='].includes(o)) {
      i++
      const b = atom()
      return b ? { op: 'cmp', cmp: o, a, b } : null
    }
    return a
  }
  const and = (): Node | null => {
    let a = cmp()
    while (a && peek() === '&&') {
      i++
      const b = cmp()
      a = b ? { op: 'and', a, b } : null
    }
    return a
  }
  function or(): Node | null {
    let a = and()
    while (a && peek() === '||') {
      i++
      const b = and()
      a = b ? { op: 'or', a, b } : null
    }
    return a
  }
  const e = or()
  return e && i === toks.length ? e : null
}
/** Named-function refines `zparse::check_hook` copies, tied to the function text (as tools/zod.ts). */
const FN_REFINES: Record<string, string> = {
  pincode: '37c2abf0785b',
  safe_image: '9d8e120ad049',
  safe_link: 'e7e6f23ca1c2',
  https_prefix: '9d2a30218a4e',
  phone: 'e1bb8933c698',
  money_format: '8dfbe221b7f1',
  series_pattern: 'c88bb9d13450',
}
const fnHook = (fn: unknown) => {
  const h = new Bun.CryptoHasher('sha1')
    .update(norm(String(fn)))
    .digest('hex')
    .slice(0, 12)
  return Object.entries(FN_REFINES).find(([, x]) => x === h)?.[0]
}

// ---------------------------------------------------------------- the walk

const PATTERN_CHECK = norm(String((z.uuid() as Z)._zod.check))
const REGEX_CHECK = norm(
  String(
    ((z.string() as unknown as { regex: (r: RegExp) => Z }).regex(/a/)._zod.def.checks as Z[])[0]
      ?._zod.check,
  ),
)
const HAS_LENGTH = norm(
  String(
    ((z.string() as unknown as { min: (n: number) => Z }).min(1)._zod.def.checks as Z[])[0]?._zod
      .def.when,
  ),
)
const PROTO = new Set(Object.getOwnPropertyNames(Object.prototype))
const json = (v: unknown, what: string) => {
  if (v === undefined) return no(`${what} undefined`)
  const s = JSON.stringify(v)
  if (s === undefined || JSON.stringify(JSON.parse(s)) !== s) return no(`${what} not JSON`)
  return JSON.parse(s) as unknown
}
const primitive = (v: unknown) =>
  v === null ||
  typeof v === 'string' ||
  typeof v === 'boolean' ||
  (typeof v === 'number' && Number.isFinite(v))

function check(c: Z, ownerType: string): Node | null {
  const d = c._zod.def
  const kind = String(d.check)
  if (kind === 'describe' || kind === 'meta') return null
  const base: Node = {}
  const e = errOf(d.error)
  if (e !== undefined) base.e = e
  if (d.abort) base.abort = true
  if (['min_length', 'max_length', 'length_equals'].includes(kind)) {
    if (norm(String(d.when)) !== HAS_LENGTH) no('length check with its own when')
    const n = (
      kind === 'min_length' ? d.minimum : kind === 'max_length' ? d.maximum : d.length
    ) as number
    return { ...base, k: kind === 'min_length' ? 'min' : kind === 'max_length' ? 'max' : 'len', n }
  }
  if (d.when !== undefined) no(`check ${kind} with when`)
  if (kind === 'overwrite') {
    const tx = String(d.tx).replace(/\s+/g, ' ')
    if (/^\(?\w+\)? => \w+\.trim\(\)$/.test(tx)) return { k: 'trim' }
    if (/^\(?\w+\)? => \w+\.toLowerCase\(\)$/.test(tx)) return { k: 'lower' }
    if (/^\(?\w+\)? => \w+\.toUpperCase\(\)$/.test(tx)) return { k: 'upper' }
    return no(`overwrite ${tx.slice(0, 60)}`)
  }
  if (kind === 'string_format') {
    if (ownerType !== 'string') no('string format on a non-string')
    const f = String(d.format)
    if (f === 'starts_with') return { ...base, k: 'starts', s: d.prefix }
    if (f === 'ends_with') return { ...base, k: 'ends', s: d.suffix }
    const src = norm(String(c._zod.check))
    if (src !== PATTERN_CHECK && src !== REGEX_CHECK) return no(`string format ${f}`)
    const p = d.pattern as RegExp
    if (!(p instanceof RegExp)) return no(`string format ${f} without pattern`)
    const r = rustRegex(p)
    return {
      ...base,
      k: 'fmt',
      format: src === REGEX_CHECK ? 'regex' : f,
      pattern: p.toString(),
      rx: r.rx,
      astral: r.astral,
    }
  }
  if (kind === 'greater_than' || kind === 'less_than') {
    if (
      typeof d.value !== 'number' ||
      !Number.isInteger(d.value) ||
      Math.abs(d.value) > Number.MAX_SAFE_INTEGER
    )
      no(`${kind} ${String(d.value)}`)
    return {
      ...base,
      k: kind === 'greater_than' ? 'gt' : 'lt',
      v: d.value,
      incl: Boolean(d.inclusive),
    }
  }
  if (kind === 'multiple_of') {
    if (typeof d.value !== 'number' || String(d.value) !== JSON.stringify(d.value))
      no('multiple_of value')
    return { ...base, k: 'mult', v: d.value }
  }
  if (kind === 'number_format') {
    const f = String(d.format)
    if (!['safeint', 'int32', 'uint32'].includes(f)) no(`number format ${f}`)
    return { ...base, k: 'numfmt', format: f }
  }
  if (kind === 'custom') {
    if (typeof d.fn !== 'function') return no('superRefine')
    const out: Node = { ...base, k: 'refine', path: json(d.path ?? [], 'refine path') }
    if (d.params !== undefined) out.params = json(d.params, 'refine params')
    const hook = fnHook(d.fn)
    if (hook) return { ...out, hook }
    const expr = predicate(String(d.fn))
    if (!expr) return no(`refine ${String(d.fn).replace(/\s+/g, ' ').slice(0, 80)}`)
    return { ...out, expr }
  }
  return no(`check ${kind}`)
}

const defs: Record<string, Node> = {}
const lazyNames = new Map<unknown, string>()

function walk(x: Z): Node {
  const def = x._zod.def
  const type = String(def.type)
  const out: Node = {}
  const e = errOf(def.error)
  if (e !== undefined) out.e = e
  const own = x._zod.traits.has('$ZodCheck') && type !== 'custom' ? [x] : []
  const ck = [...own, ...(def.checks ?? [])]
    .map((c) => check(c, type))
    .filter((c): c is Node => c !== null)
  if (ck.length) out.ck = ck
  // a format schema's own check raises its issues as the schema: its message is the schema's
  if (own.length && ck[0]) {
    delete ck[0].e
  }
  switch (type) {
    case 'string':
      if (def.coerce) no('coerce')
      return { t: 'str', ...out }
    case 'number':
      if (def.coerce) no('coerce')
      return { t: 'num', ...out }
    case 'boolean':
      if (def.coerce) no('coerce')
      return { t: 'bool', ...out }
    case 'null':
      return { t: 'null', ...out }
    case 'any':
    case 'unknown':
      return { t: 'any', ...out }
    case 'enum': {
      const vals = core.util.getEnumValues(def.entries)
      if (!vals.every(primitive)) no('enum values')
      return { t: 'enum', vals, ...out }
    }
    case 'literal': {
      const vals = def.values as unknown[]
      if (!vals.every(primitive)) no('literal values')
      return { t: 'enum', vals, ...out }
    }
    case 'object': {
      const catchall = def.catchall as Z | undefined
      const ct = catchall?._zod.def.type
      const mode = !catchall
        ? 'strip'
        : ct === 'never'
          ? 'strict'
          : ct === 'unknown' || ct === 'any'
            ? 'loose'
            : no(`object catchall ${String(ct)}`)
      if (catchall && (catchall._zod.def.checks?.length || catchall._zod.def.error))
        no('catchall with checks')
      const shape = def.shape as Record<string, Z>
      if (Object.getOwnPropertySymbols(shape).length) no('symbol keys')
      const keys = Object.keys(shape).map((k) => {
        if (PROTO.has(k) || k === '__proto__') no(`key ${k}`)
        const s = shape[k] as Z
        return [k, walk(s), s._zod.optin ?? null, s._zod.optout ?? null]
      })
      return { t: 'obj', mode, keys, ...out }
    }
    case 'array':
      return { t: 'arr', el: walk(def.element as Z), ...out }
    case 'record': {
      const key = def.keyType as Z
      if (key._zod.values || def.mode === 'loose' || def.partial) no('record with listed keys')
      const k = walk(key)
      if (k.t !== 'str') no('record key not a string')
      return { t: 'rec', key: k, val: walk(def.valueType as Z), ...out }
    }
    case 'optional':
      if (x._zod.traits.has('$ZodExactOptional')) no('exactOptional')
      return {
        t: 'opt',
        inner: walk(def.innerType as Z),
        dfl: (def.innerType as Z)._zod.optin === 'defaulted',
        ...out,
      }
    case 'nullable':
      return { t: 'nullable', inner: walk(def.innerType as Z), ...out }
    case 'default':
    case 'prefault': {
      let val: unknown
      try {
        val = def.defaultValue
      } catch {
        return no('default value')
      }
      const node: Node = {
        t: type === 'default' ? 'def' : 'pre',
        inner: walk(def.innerType as Z),
        ...out,
      }
      if (val === undefined) no('default undefined')
      const s = JSON.stringify(val)
      if (s !== undefined && JSON.stringify(JSON.parse(s)) === s) node.val = JSON.parse(s)
      else node.opaque = true
      return node
    }
    case 'catch':
      return { t: 'catch', inner: walk(def.innerType as Z), ...out }
    case 'nonoptional':
      return { t: 'nonopt', inner: walk(def.innerType as Z), ...out }
    case 'transform': {
      const fn = def.transform as (...a: unknown[]) => unknown
      if (fn.length > 1 || /addIssue|\bctx\b|\bpayload\b/.test(String(fn)))
        no('transform that reports issues')
      return { t: 'tx', ...out }
    }
    case 'pipe':
      return { t: 'pipe', in: walk(def.in as Z), out: walk(def.out as Z), ...out }
    case 'union':
      if (def.discriminator !== undefined || def.inclusive === false)
        no('discriminated or exclusive union')
      return { t: 'union', opts: (def.options as Z[]).map(walk), ...out }
    case 'lazy': {
      let name = lazyNames.get(x)
      if (!name) {
        name = `lazy${lazyNames.size}`
        lazyNames.set(x, name)
        defs[name] = walk((def.getter as () => Z)())
      }
      return { t: 'ref', name, ...out }
    }
    default:
      return no(`type ${type}`)
  }
}

// ---------------------------------------------------------------- run

const programs: Record<string, Node> = {}
const gaps = new Map<string, string[]>()
let seen = 0
for (const path of rustPaths()) {
  const p = procedureAt(appRouter, path) as {
    '~orpc': {
      inputSchema?: Z
      middlewares: unknown[]
      inputValidationIndex: number
      handler: unknown
    }
  } | null
  if (!p) continue
  seen++
  const o = p['~orpc']
  const gap = (why: string) => gaps.set(why, [...(gaps.get(why) ?? []), path])
  if (!o.inputSchema) continue
  const before = o.middlewares.slice(
    0,
    Math.min(Math.max(0, o.inputValidationIndex), o.middlewares.length),
  )
  const extra = before.find((m) => !BASE_MW.has(norm(String(m))))
  if (extra) {
    gap(
      `middleware before the input check: ${(extra as { name?: string }).name || norm(String(extra)).slice(0, 40)}`,
    )
    continue
  }
  if (ALSO.has(o.handler)) {
    gap('also-needs (reads the raw input before zod)')
    continue
  }
  for (const k of Object.keys(defs)) delete defs[k]
  lazyNames.clear()
  try {
    const root = walk(o.inputSchema)
    programs[path] = Object.keys(defs).length ? { t: 'defs', defs: { ...defs }, root } : root
  } catch (err) {
    if (!(err instanceof Unsupported)) throw err
    gap(err.message)
  }
}
const sorted = Object.fromEntries(Object.entries(programs).sort(([a], [b]) => (a < b ? -1 : 1)))
writeFileSync(join(import.meta.dir, '../src/zissues/programs.json'), `${JSON.stringify(sorted)}\n`)
console.log(
  `procedures named in api-rs: ${seen}, issue programs written: ${Object.keys(programs).length}`,
)
if (process.env.ZISSUES_GAPS)
  writeFileSync(process.env.ZISSUES_GAPS, JSON.stringify(Object.fromEntries(gaps), null, 1))
for (const [why, paths] of [...gaps].sort((a, b) => b[1].length - a[1].length))
  console.log(
    `  ${paths.length} x ${why}: ${paths.slice(0, 4).join(', ')}${paths.length > 4 ? ' ...' : ''}`,
  )
