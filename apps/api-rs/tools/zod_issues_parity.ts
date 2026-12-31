/**
 * Proves `src/zissues/programs.json` against the real input schemas: for every program it builds
 * inputs around the schema (a valid one, then each field missing, null, the wrong type, at and
 * past its bounds, off its pattern or enum, extra keys, several at once, ...), runs the
 * procedure's own `inputSchema['~standard'].validate(input)` (what oRPC runs) and writes each
 * input with `JSON.stringify(issues)` to a cases file. The Rust side then compares byte for byte:
 *
 *   cd packages/api && bun --no-env-file ../../apps/api-rs/tools/zod_issues_parity.ts <cases.json> [perProcedure]
 *   cd apps/api-rs && ZISSUES_CASES=<cases.json> cargo test --bins zissues::tests::parity_cases -- --ignored --nocapture
 *
 * (a worktree without node_modules: `--preload ../../apps/api-rs/tools/wt_resolve.ts` with
 * WT=<worktree> MAIN=<main checkout>, as tools/zod_issues.ts)
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

// biome-ignore lint/suspicious/noExplicitAny: walks the loose JSON programs
type Node = Record<string, any>
const ROOT = join(import.meta.dir, '../../..').replaceAll('\\', '/')
await import(`${ROOT}/packages/api/src/index`)
const { appRouter } = (await import(`${ROOT}/packages/api/src/routers/_app`)) as {
  appRouter: unknown
}
const { procedureAt } = (await import(`${ROOT}/packages/api/src/mcp/action-catalogue`)) as {
  // biome-ignore lint/suspicious/noExplicitAny: an oRPC procedure, read loosely
  procedureAt: (r: unknown, p: string) => any
}

const out = process.argv[2]
if (!out) throw new Error('usage: zod_issues_parity.ts <cases.json> [perProcedure]')
const PER = Number(process.argv[3] ?? 60)
const programs = JSON.parse(
  readFileSync(join(import.meta.dir, '../src/zissues/programs.json'), 'utf8'),
) as Record<string, Node>

let seed = Number(process.env.ZISSUES_SEED ?? 20261231)
const rnd = () => {
  seed = (seed * 1103515245 + 12345) % 2147483648
  return seed / 2147483648
}
const pick = <T>(a: T[]): T => a[Math.floor(rnd() * a.length)] as T
const UNDEF = Symbol('undefined')

const UUID = '01a291d0-7db4-7741-8351-91fff6736828'
const FMT_SAMPLES: Record<string, string> = {
  uuid: UUID,
  guid: UUID,
  email: 'a.b@example.com',
  e164: '+919876543210',
  datetime: '2026-01-15T10:00:00.000Z',
  date: '2026-01-15',
  time: '10:00:00',
  cuid: 'cjld2cjxh0000qzrmn831i7rn',
  ulid: '01ARZ3NDEKTSV4RRFFQ69G5FAV',
  lowercase: 'abc',
  uppercase: 'ABC',
}
const ODD_STRINGS = [
  '',
  ' ',
  'x',
  'abc',
  'ABC',
  'a b',
  '  padded  ',
  '\tx\n',
  '١٢٣',
  '123',
  '12.5',
  '-1',
  'K',
  'ſ',
  'é',
  '😀',
  'a😀b',
  '😀😀😀😀😀😀',
  'null',
  'true',
  UUID,
  UUID.toUpperCase(),
  '01a291d0-7db4-0741-8351-91fff6736828',
  'a@b',
  'a@b.co',
  'x'.repeat(300),
  'https://x.in',
  '/path',
  '<b>',
  'İ',
  '\u00a0x\u00a0',
  '\u0085x',
  '\ufeffx',
]

function deref(n: Node, defs: Node, depth = 0): Node {
  return n.t === 'ref' && depth < 4 ? deref(defs[n.name], defs, depth + 1) : n
}

/** A value the node probably takes (best effort: any value is a fair case). */
function sample(n: Node, defs: Node, depth = 0): unknown {
  n = deref(n, defs)
  if (depth > 5) return UNDEF
  switch (n.t) {
    case 'str': {
      let s = 'abc'
      for (const c of n.ck ?? []) {
        if (c.k === 'fmt') {
          s = FMT_SAMPLES[c.format] ?? s
          const re = new RegExp(
            c.pattern.slice(1, c.pattern.lastIndexOf('/')),
            c.pattern.slice(c.pattern.lastIndexOf('/') + 1),
          )
          if (!re.test(s))
            s =
              [
                ...ODD_STRINGS,
                'abc-def',
                'a1',
                'AB12',
                '123456',
                'IN',
                'INR',
                '#ff0000',
                '10:30',
                '2026-01-15',
                'abc_def',
              ].find((x) => re.test(x)) ?? s
        }
        if (c.k === 'starts') s = c.s + s
        if (c.k === 'ends') s = s + c.s
      }
      for (const c of n.ck ?? []) {
        if (c.k === 'min' && s.length < c.n) s = s.padEnd(c.n, 'a')
        if (c.k === 'len') s = s.padEnd(c.n, 'a').slice(0, c.n)
        if (c.k === 'max' && s.length > c.n) s = s.slice(0, c.n)
      }
      return s
    }
    case 'num': {
      let v = 1
      for (const c of n.ck ?? []) {
        if (c.k === 'gt') v = Math.max(v, c.incl ? c.v : c.v + 1)
        if (c.k === 'lt') v = Math.min(v, c.incl ? c.v : c.v - 1)
        if (c.k === 'mult') v = c.v
      }
      return v
    }
    case 'bool':
      return true
    case 'null':
      return null
    case 'any':
      return 'any'
    case 'enum':
      return n.vals[0]
    case 'obj': {
      const o: Record<string, unknown> = {}
      for (const [k, child] of n.keys) {
        const v = sample(child, defs, depth + 1)
        if (v !== UNDEF) o[k] = v
      }
      return o
    }
    case 'arr': {
      const min = (n.ck ?? []).find((c: Node) => c.k === 'min' || c.k === 'len')?.n ?? 1
      const v = sample(n.el, defs, depth + 1)
      return Array.from({ length: Math.min(Math.max(min, 1), 3) }, () => (v === UNDEF ? 'x' : v))
    }
    case 'rec': {
      const v = sample(n.val, defs, depth + 1)
      return v === UNDEF ? {} : { k1: v }
    }
    case 'opt':
    case 'nullable':
    case 'def':
    case 'pre':
    case 'catch':
    case 'nonopt':
      return sample(n.inner, defs, depth + 1)
    case 'pipe':
      return sample(n.in, defs, depth + 1)
    case 'union':
      return sample(n.opts[0], defs, depth + 1)
    default:
      return UNDEF
  }
}

/** Bad and edge values for one position. */
function variants(n: Node, defs: Node): unknown[] {
  n = deref(n, defs)
  const base: unknown[] = [UNDEF, null, 0, 1.5, -1, true, '', 'x', [], {}, [1], { a: 1 }]
  switch (n.t) {
    case 'str': {
      const v = [...base, ...ODD_STRINGS.filter(() => rnd() < 0.5)]
      for (const c of n.ck ?? []) {
        if (['min', 'max', 'len'].includes(c.k))
          for (const d of [-1, 0, 1])
            if (c.n + d >= 0 && c.n + d < 5000) {
              v.push(
                'a'.repeat(c.n + d),
                ' '.repeat(c.n + d),
                '😀'.repeat(Math.max(0, c.n + d)),
                `${'😀'.repeat(Math.ceil((c.n + d) / 2))}`.slice(0, c.n + d),
              )
            }
        if (c.k === 'fmt')
          v.push(
            FMT_SAMPLES[c.format] ?? 'abc',
            ` ${FMT_SAMPLES[c.format] ?? 'abc'} `,
            (FMT_SAMPLES[c.format] ?? 'abc').toUpperCase(),
          )
        if (c.k === 'starts' || c.k === 'ends') v.push(c.s, `x${c.s}x`)
      }
      return v
    }
    case 'num': {
      const v = [
        ...base,
        2,
        10,
        100,
        0.1,
        1e20,
        -1e20,
        9007199254740992,
        -9007199254740992,
        2147483648,
        -2147483649,
        4294967296,
        3.000001,
        '1',
      ]
      for (const c of n.ck ?? [])
        if (typeof c.v === 'number')
          v.push(c.v, c.v - 1, c.v + 1, c.v - 0.5, c.v + 0.5, c.v * 3, c.v * 2.5)
      return v
    }
    case 'enum':
      return [
        ...base,
        ...n.vals,
        ...n.vals.map((x: unknown) => (typeof x === 'string' ? x.toUpperCase() : x)),
        'nope',
        1,
      ]
    case 'arr': {
      const s = sample(n.el, defs)
      const el = s === UNDEF ? 'x' : s
      const v: unknown[] = [...base, [el], [el, null], [null], ['x', 1, true], [el, { zz: 1 }]]
      for (const c of n.ck ?? [])
        if (typeof c.n === 'number' && c.n < 400)
          for (const d of [-1, 0, 1])
            if (c.n + d >= 0)
              v.push(Array(c.n + d).fill(el), [...Array(Math.max(0, c.n + d - 1)).fill(el), null])
      return v
    }
    case 'obj':
    case 'rec': {
      const s = sample(n, defs)
      const o = s && typeof s === 'object' ? (s as Record<string, unknown>) : {}
      return [
        ...base,
        { ...o, zzExtra: 1 },
        { ...o, 10: 1, 2: 'x', zz: null },
        {},
        { 0: 'a', b: 'c' },
      ]
    }
    default:
      return base
  }
}

/** Every position (path of keys/indexes) with its node, through wrappers. */
function positions(
  n: Node,
  defs: Node,
  at: (string | number)[] = [],
  depth = 0,
  acc: [(string | number)[], Node][] = [],
) {
  n = deref(n, defs)
  while (['opt', 'nullable', 'def', 'pre', 'catch', 'nonopt', 'pipe'].includes(n.t))
    n = deref(n.t === 'pipe' ? n.in : n.inner, defs)
  if (depth > 4) return acc
  acc.push([at, n])
  if (n.t === 'obj')
    for (const [k, child] of n.keys) positions(child, defs, [...at, k], depth + 1, acc)
  if (n.t === 'arr') positions(n.el, defs, [...at, 0], depth + 1, acc)
  if (n.t === 'rec') positions(n.val, defs, [...at, 'k1'], depth + 1, acc)
  if (n.t === 'union') for (const o of n.opts) positions(o, defs, at, depth + 1, acc)
  return acc
}

function setAt(root: unknown, path: (string | number)[], v: unknown): unknown {
  if (!path.length) return v
  const [k, ...rest] = path
  const cur =
    root && typeof root === 'object'
      ? Array.isArray(root)
        ? [...root]
        : { ...(root as object) }
      : typeof k === 'number'
        ? []
        : {}
  const next = setAt((cur as Record<string, unknown>)[k as string], rest, v)
  if (next === UNDEF) delete (cur as Record<string, unknown>)[k as string]
  else (cur as Record<string, unknown>)[k as string] = next
  return cur
}

const cases: { path: string; input: unknown; issues: string }[] = []
let failing = 0
for (const [path, prog] of Object.entries(programs)) {
  const schema = procedureAt(appRouter, path)?.['~orpc']?.inputSchema
  if (!schema) throw new Error(`no schema for ${path}`)
  const defs = prog.t === 'defs' ? prog.defs : {}
  const root = prog.t === 'defs' ? prog.root : prog
  const good = sample(root, defs)
  const inputs: unknown[] = [good, 'x', 1, [], true, {}]
  const pos = positions(root, defs)
  const singles: unknown[] = []
  for (const [at, node] of pos)
    for (const v of variants(node, defs)) singles.push(setAt(good, at, v))
  // every single change while there is room, then random pairs and triples
  const room = Math.max(PER - inputs.length, 10)
  if (singles.length <= room * 0.7) inputs.push(...singles)
  else for (let i = 0; i < room * 0.7; i++) inputs.push(pick(singles))
  for (let i = 0; i < room * 0.3; i++) {
    let v = good
    for (let j = 0; j < 2 + Math.floor(rnd() * 3); j++) {
      const [at, node] = pick(pos)
      v = setAt(v, at, pick(variants(node, defs)))
    }
    inputs.push(v)
  }
  const seenInputs = new Set<string>()
  for (const raw of inputs) {
    if (raw === UNDEF) continue
    const text = JSON.stringify(raw)
    // a lone surrogate (JSON.stringify writes it as \udXXX) is not valid UTF-8: api-rs cannot read such a body (it hands back)
    if (text === undefined || seenInputs.has(text) || /\\ud[89a-f]/i.test(text)) continue
    seenInputs.add(text)
    const input = JSON.parse(text)
    let r: { issues?: unknown[] }
    try {
      r = await schema['~standard'].validate(input)
    } catch {
      continue
    }
    if (r.issues?.length) failing++
    cases.push({ path, input, issues: JSON.stringify(r.issues ?? []) })
  }
}
writeFileSync(out, JSON.stringify(cases))
console.log(
  `programs: ${Object.keys(programs).length}, cases: ${cases.length} (zod refuses ${failing})`,
)
