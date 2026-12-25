/**
 * Turns a Zod schema into a small JSON program that `src/procs/zparse.rs` runs, so a Rust read
 * can parse saved settings exactly like `Schema.safeParse(raw)` does in TS.
 *
 *   cd packages/api && bun ../../apps/api-rs/tools/zod.ts <module> <export> <name>
 *   e.g. bun ../../apps/api-rs/tools/zod.ts @commerce/core ReturnPolicySchema return_policy
 *
 * Writes `src/procs/zod/<name>.json` and prints the default (`Schema.parse({})` when that works).
 * Anything the program cannot express exactly (an unknown transform, refine, regex Rust can't
 * compile, ...) becomes `{ "t": "unsupported" }`: the Rust side then hands the call back to TS.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

type Node = Record<string, unknown>
const [modName, exportName, outName] = process.argv.slice(2)
if (!modName || !exportName || !outName) throw new Error('usage: zod.ts <module> <export> <name>')

const API_DIR = join(import.meta.dir, '../../../packages/api/')
// Load the router first: plugin packages import each other through commerce.config in that order.
await import('../../../packages/api/src/routers/_app')
const mod = (await import(Bun.resolveSync(modName, API_DIR))) as Record<string, unknown>
const schema = mod[exportName] as { _zod: { def: Record<string, unknown> }; safeParse: (v: unknown) => { success: boolean; data?: unknown } }
if (!schema?._zod) throw new Error(`${exportName} is not a Zod schema in ${modName}`)

/** Constants a transform may name, looked up in the same module (and @commerce/core). */
const core = (await import(Bun.resolveSync('@commerce/core', API_DIR))) as Record<string, unknown>
const constant = (name: string): unknown => mod[name] ?? core[name]

/**
 * A regex constant a refine tests with (`PHONE.test(v)`): exported from the module or core, else
 * the `const NAME = /.../` literal in packages/: of several, the one in the file that holds the
 * refine itself (compared without spaces and quote style). Flag-free only.
 */
function regexConstant(name: string, fnSrc: string): string | null {
  const c = constant(name)
  if (c instanceof RegExp) return c.flags.replace('u', '') === '' ? c.source : null
  const norm = (x: string) => x.replace(/\s+/g, '').replace(/'/g, '"')
  const fn = norm(fnSrc)
  const found = new Set<string>()
  const near = new Set<string>()
  const glob = new Bun.Glob('**/src/**/*.ts')
  const root = join(import.meta.dir, '../../../packages')
  for (const f of glob.scanSync(root)) {
    if (f.includes('node_modules')) continue
    const src = readFileSync(join(root, f), 'utf8')
    for (const m of src.matchAll(new RegExp(`^(?:export )?const ${name} = /(.+)/([a-z]*)$`, 'gm'))) {
      if ((m[2] as string).replace('u', '') !== '') return null
      found.add(m[1] as string)
      if (norm(src).includes(fn)) near.add(m[1] as string)
    }
  }
  if (found.size === 1) return [...found][0] as string
  return near.size === 1 ? ([...near][0] as string) : null
}

/** Zod's email pattern (`z.string().email()`), flag-free, as Rust's regex reads it. */
const zodPkg = (await import(Bun.resolveSync('zod', API_DIR))) as { z: { string: () => { email: () => { _zod: { def: { checks: { _zod: { def: { pattern?: RegExp } } }[] } } } } } }
const emailRe = zodPkg.z.string().email()._zod.def.checks[0]?._zod.def.pattern
const EMAIL = emailRe && emailRe.flags.replace('u', '') === '' ? emailRe.source : null

const gaps: string[] = []
const unsupported = (why: string): Node => {
  gaps.push(why)
  return { t: 'unsupported', why }
}

/** The module in packages/ that exports `name` (`export function|const name`), loaded. */
async function exportedFrom(name: string): Promise<Record<string, unknown> | undefined> {
  const root = join(import.meta.dir, '../../../packages')
  for (const f of new Bun.Glob('**/src/**/*.ts').scanSync(root)) {
    if (f.includes('node_modules') || f.endsWith('.test.ts')) continue
    const src = readFileSync(join(root, f), 'utf8')
    if (new RegExp(`^export (?:async )?(?:function|const) ${name}\\b`, 'm').test(src)) return (await import(join(root, f))) as Record<string, unknown>
  }
  return undefined
}

/**
 * `z.preprocess((v) => parseX(v), S)`: `parseX` must be one of the two lenient parser shapes,
 * read from its source: `S.safeParse(raw ?? {})` else a fixed default (`or_default`), or else the
 * default with each field that parses on its own kept (`fieldwise`). The default is what
 * `parseX` returns for a value that can never parse (42), so it is the real one.
 */
function preprocess(src: string): Node {
  const s = src.replace(/\s+/g, ' ').trim()
  const m = s.match(/^\(?(\w+)\)? => (\w+)\(\1\)$/)
  const fn = m ? (constant(m[2] as string) ?? preloaded.get(m[2] as string)?.[m[2] as string]) : undefined
  if (typeof fn !== 'function') return unsupported(`preprocess ${s.slice(0, 120)}`)
  const body = String(fn).replace(/\s+/g, ' ')
  const lenient = body.match(/const (\w+) = (\w+)\.safeParse\((\w+) \?\? \{\}\);? (?:if \(\1\.success\) return \1\.data|return \1\.success \? \1\.data :)/)
  const home = m ? preloaded.get(m[2] as string) : undefined
  const schema = lenient ? (constant(lenient[2] as string) ?? home?.[lenient[2] as string]) : undefined
  if (!lenient || !(schema as { _zod?: unknown })?._zod) return unsupported(`preprocess ${m?.[2]} shape`)
  const fallback = JSON.parse(JSON.stringify((fn as (v: unknown) => unknown)(42)))
  const fieldwise = /\.shape\b/.test(body) && /field\?\.safeParse\(value\)/.test(body)
  if (fieldwise && !/if \(\w+\.success\) return \w+\.data/.test(body)) return unsupported(`preprocess ${m?.[2]} shape`)
  return { t: fieldwise ? 'fieldwise' : 'or_default', schema: walk(schema as never), default: fallback }
}

/** Known transform shapes, by their source text. */
function transform(src: string): Node {
  const s = src.replace(/\s+/g, ' ').trim()
  // `(r) => LIST.filter((code) => r.includes(code))`: keep LIST's order, only the codes given.
  let m = s.match(/^\(?(\w+)\)? => (\w+)\.filter\(\(?(\w+)\)? => \1\.includes\(\3\)\)$/)
  if (m) {
    const list = constant(m[2] as string)
    if (Array.isArray(list)) return { t: 'tx', hook: 'keep_order', list }
  }
  // `(r) => [...new Set(r)]`: first-seen order, no repeats.
  m = s.match(/^\(?(\w+)\)? => \[\.\.\.new Set\(\1\)\]$/)
  if (m) return { t: 'tx', hook: 'dedupe' }
  // `(qs) => qs.filter(Boolean)`: drop the falsy items (blank strings, 0, false, null).
  m = s.match(/^\(?(\w+)\)? => \1\.filter\(Boolean\)$/)
  if (m) return { t: 'tx', hook: 'filter_truthy' }
  return unsupported(`transform ${s.slice(0, 160)}`)
}

/**
 * A refine's predicate as a small expression tree: `(s) => s.a.b > s.c || s.kind !== 'x'`.
 * Paths on the parameter, number / string / boolean / null literals, === !== > >= < <=, && || !
 * and parentheses. Anything else is unsupported.
 */
function predicate(src: string): Node | null {
  const fnSrc = src
  const m = src
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/z\.string\(\)\.email\(\)\.safeParse\(([\w.]+)\)\.success/g, '__email__($1)')
    .match(/^\(?(\w+)\)? => (.+)$/)
  if (!m) return null
  const param = m[1] as string
  const toks = (m[2] as string).match(/'[^']*'|"[^"]*"|===|!==|>=|<=|&&|\|\||[()!<>]|[\w.$]+/g) ?? []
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
    // `PHONE.test(v)` / `z.string().email().safeParse(v).success`: a regex test of a path.
    const test = t === '__email__' ? EMAIL : /^\w+\.test$/.test(t) ? regexConstant(t.slice(0, -5), fnSrc.replace(/^[^=]*=>\s*/, '')) : undefined
    if (test !== undefined) {
      if (test === null || toks[i++] !== '(') return null
      const a = atom()
      if (!a || !('path' in a) || toks[i++] !== ')') return null
      return { op: 'test', re: test, a }
    }
    if (t === param) return { path: [] }
    if (t.startsWith(`${param}.`)) return { path: t.slice(param.length + 1).split('.') }
    // A named constant from the module (e.g. MAX_PAISE).
    const c = constant(t)
    if (typeof c === 'number' || typeof c === 'string') return { lit: c }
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

/** An object's `.refine` checks around its program; superRefine and unknown shapes are unsupported. */
function refined(inner: Node, checks: { _zod: { def: Record<string, unknown> } }[]): Node {
  let out = inner
  for (const c of checks) {
    const d = c._zod.def
    if (d.check !== 'custom') return unsupported(`check ${String(d.check)}`)
    const e = predicate(String(d.fn))
    if (!e) return unsupported(`refine ${String(d.fn).replace(/\s+/g, ' ').slice(0, 120)}`)
    out = { t: 'refine', inner: out, expr: e }
  }
  return out
}

function str(def: Record<string, unknown>): Node {
  const out: Node = { t: 'str', ops: [] as unknown[] }
  // `.refine` checks run on the finished string, so none may come before a trim/case overwrite.
  const refines: Node[] = []
  for (const c of (def.checks as { _zod: { def: Record<string, unknown> } }[] | undefined) ?? []) {
    const d = c._zod.def
    if (d.check === 'custom') {
      const e = predicate(String(d.fn))
      if (!e) return unsupported(`string refine ${String(d.fn).replace(/\s+/g, ' ').slice(0, 120)}`)
      refines.push(e)
      continue
    }
    if (refines.length && d.check === 'overwrite') return unsupported('string overwrite after refine')
    if (d.check === 'overwrite') {
      const tx = String(d.tx).replace(/\s+/g, ' ')
      if (/=> \w+\.trim\(\)$/.test(tx)) (out.ops as unknown[]).push('trim')
      else if (/=> \w+\.toLowerCase\(\)$/.test(tx)) (out.ops as unknown[]).push('lower')
      else if (/=> \w+\.toUpperCase\(\)$/.test(tx)) (out.ops as unknown[]).push('upper')
      else return unsupported(`string overwrite ${tx}`)
    } else if (d.check === 'min_length') (out.ops as unknown[]).push({ min: d.minimum })
    else if (d.check === 'max_length') (out.ops as unknown[]).push({ max: d.maximum })
    else if (d.check === 'length_equals') (out.ops as unknown[]).push({ min: d.length }, { max: d.length })
    else if (d.check === 'string_format') {
      const p = d.pattern as RegExp | undefined
      if (!p || p.flags.replace('u', '') !== '') return unsupported(`string format ${String(d.format)}`)
      ;(out.ops as unknown[]).push({ re: p.source })
    } else return unsupported(`string check ${String(d.check)}`)
  }
  return refines.reduce<Node>((inner, expr) => ({ t: 'refine', inner, expr }), out)
}

function num(def: Record<string, unknown>): Node {
  const out: Node = { t: 'num' }
  for (const c of (def.checks as { _zod: { def: Record<string, unknown> } }[] | undefined) ?? []) {
    const d = c._zod.def
    if (d.check === 'number_format' && (d.format === 'safeint' || d.format === 'int32')) out.int = d.format
    else if (d.check === 'greater_than') Object.assign(out, { gt: d.value, gtIncl: d.inclusive })
    else if (d.check === 'less_than') Object.assign(out, { lt: d.value, ltIncl: d.inclusive })
    else if (d.check === 'multiple_of') out.step = d.value
    else return unsupported(`number check ${String(d.check)}`)
  }
  return out
}

function walk(x: { _zod: { def: Record<string, unknown> } }): Node {
  const def = x._zod.def
  const checks = def.checks as unknown[] | undefined
  switch (def.type) {
    case 'string':
      return str(def)
    case 'number':
      return num(def)
    case 'boolean':
      return checks?.length ? unsupported('boolean check') : { t: 'bool' }
    case 'enum':
      return { t: 'enum', vals: Object.values(def.entries as Record<string, unknown>) }
    case 'literal':
      return { t: 'enum', vals: def.values as unknown[] }
    case 'unknown':
    case 'any':
      return { t: 'any' }
    case 'null':
      return { t: 'enum', vals: [null] }
    case 'array': {
      const out: Node = { t: 'arr', el: walk(def.element as never) }
      for (const c of (checks as { _zod: { def: Record<string, unknown> } }[] | undefined) ?? []) {
        const d = c._zod.def
        if (d.check === 'min_length') out.min = d.minimum
        else if (d.check === 'max_length') out.max = d.maximum
        else if (d.check === 'length_equals') Object.assign(out, { min: d.length, max: d.length })
        else return unsupported(`array check ${String(d.check)}`)
      }
      return out
    }
    case 'object': {
      const catchall = def.catchall as { _zod: { def: { type: string } } } | undefined
      const mode = !catchall ? 'strip' : catchall._zod.def.type === 'never' ? 'strict' : catchall._zod.def.type === 'unknown' ? 'loose' : null
      if (!mode) return unsupported('object catchall')
      const shape = def.shape as Record<string, never>
      const obj: Node = { t: 'obj', mode, keys: Object.entries(shape).map(([k, v]) => [k, walk(v)]) }
      return checks?.length ? refined(obj, checks as never) : obj
    }
    case 'record': {
      const key = walk(def.keyType as never)
      if (key.t !== 'str' && key.t !== 'enum') return unsupported('record key')
      return { t: 'rec', key, val: walk(def.valueType as never) }
    }
    case 'default':
      return { t: 'def', inner: walk(def.innerType as never), val: def.defaultValue }
    case 'prefault':
      return { t: 'pre', inner: walk(def.innerType as never), val: def.defaultValue }
    case 'catch': {
      // `.catch(v)` gives v for any failure; only a constant value is expressible.
      const cv = def.catchValue as (ctx: unknown) => unknown
      let val: unknown
      try {
        val = cv({ error: { issues: [] }, input: undefined, value: undefined })
      } catch {
        return unsupported('catch value')
      }
      return { t: 'catch', inner: walk(def.innerType as never), val }
    }
    case 'optional':
      return { t: 'opt', inner: walk(def.innerType as never) }
    case 'nullable':
      return { t: 'nullable', inner: walk(def.innerType as never) }
    case 'pipe': {
      const outDef = (def.out as { _zod: { def: Record<string, unknown> } })._zod.def
      if (outDef.type === 'transform') return { t: 'pipe', in: walk(def.in as never), tx: transform(String(outDef.transform)) }
      const inDef = (def.in as { _zod: { def: Record<string, unknown> } })._zod.def
      if (inDef.type === 'transform') return { t: 'seq', in: preprocess(String(inDef.transform)), out: walk(def.out as never) }
      return { t: 'seq', in: walk(def.in as never), out: walk(def.out as never) }
    }
    case 'union': {
      const opts = (def.options as never[]).map(walk)
      return { t: 'union', opts }
    }
    default:
      return unsupported(`type ${String(def.type)}`)
  }
}

/** The modules of the parsers `z.preprocess` names, loaded before the (sync) walk. */
const preloaded = new Map<string, Record<string, unknown>>()
const seen = new Set<unknown>()
async function preload(x: unknown): Promise<void> {
  if (!x || typeof x !== 'object' || seen.has(x)) return
  seen.add(x)
  const def = (x as { _zod?: { def?: Record<string, unknown> } })._zod?.def
  if (def?.type === 'pipe') {
    const inDef = (def.in as { _zod: { def: Record<string, unknown> } })._zod.def
    const name = inDef.type === 'transform' ? String(inDef.transform).replace(/\s+/g, ' ').match(/=> (\w+)\(/)?.[1] : undefined
    if (name && !constant(name) && !preloaded.has(name)) {
      const home = await exportedFrom(name)
      if (home) preloaded.set(name, home)
    }
  }
  for (const v of Object.values(def ?? (x as Record<string, unknown>))) await preload(v)
}
await preload(schema)
const program = walk(schema)
const dir = join(import.meta.dir, '../src/procs/zod')
mkdirSync(dir, { recursive: true })
writeFileSync(join(dir, `${outName}.json`), `${JSON.stringify(program)}\n`)
const empty = schema.safeParse({})
console.log(`wrote src/procs/zod/${outName}.json`)
console.log(`default: ${empty.success ? JSON.stringify(empty.data) : '(parse({}) fails)'}`)
if (gaps.length) console.log(`UNSUPPORTED (Rust hands back when reached):\n  ${gaps.join('\n  ')}`)
