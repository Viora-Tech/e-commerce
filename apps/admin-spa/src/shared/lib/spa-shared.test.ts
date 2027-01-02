import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * This folder (apps/admin-spa/src/shared) holds the screens both admins run: the SPA through its
 * vite.config.ts, the Next admin through its tsconfig `paths` (`@/` falls back here). So every file
 * here must be plain client code, and the SPA must need nothing from apps/admin/src.
 * (Handoff 2027-01-01-admin-spa-move, step 6.)
 */
const shared = path.resolve(import.meta.dirname, '..')
const spa = path.resolve(shared, '..')

/**
 * Modules each admin supplies itself: the SPA's vite.config.ts `serverSwaps` points them at its
 * adapters, the Next admin keeps them in apps/admin/src. Only the router and picture wrappers may
 * be imported from here; the other three are server modules for the SPA's own route files.
 */
const SWAPPED = [
  'lib/copy-server',
  'lib/storefront-origin',
  'lib/active-store-name',
  'lib/navigation',
  'components/layout/app-image',
]
const SHARED_MAY_IMPORT = new Set(['lib/navigation', 'components/layout/app-image'])

/** The one shared wrapper that may import Next itself (the SPA aliases `next/link`). */
const NEXT_WRAPPERS = new Set(['components/layout/link.tsx'])

/** The one file outside this app both admins read: the repo's app-block list. */
const OUTSIDE = new Set([path.resolve(spa, '../../../commerce.blocks.config.ts')])

const EXTENSIONS = ['', '.ts', '.tsx', '/index.ts', '/index.tsx']
const IMPORT = /(?:import|export)[^'"]*?from\s*['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)/g

function file(base: string): string | null {
  for (const ext of EXTENSIONS) {
    const f = base + ext
    if (existsSync(f) && statSync(f).isFile()) return f
  }
  return null
}

const rel = (from: string, to: string) => path.relative(from, to).replaceAll('\\', '/')

/** Where an import lands, the way vite.config.ts resolves it; `swap:` for the swapped modules. */
function resolve(spec: string, from: string): string | null {
  if (spec.startsWith('@spa/')) return file(path.join(spa, spec.slice(5)))
  if (spec.startsWith('@/')) {
    const rest = spec.slice(2).replace(/\.tsx?$/, '')
    return SWAPPED.includes(rest) ? `swap:${rest}` : file(path.join(shared, spec.slice(2)))
  }
  if (spec.startsWith('.')) return file(path.resolve(path.dirname(from), spec))
  return null
}

/** Import specifiers in a file, leaving out comment lines (JSDoc examples show imports too). */
const imports = (f: string) =>
  [
    ...readFileSync(f, 'utf8')
      .replace(/^\s*(\*|\/\/).*$/gm, '')
      .matchAll(IMPORT),
  ].map((m) => (m[1] ?? m[2]) as string)

function sources(dir: string): string[] {
  return readdirSync(dir, { recursive: true, encoding: 'utf8' })
    .filter((f) => /\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f) && !f.includes('node_modules'))
    .map((f) => path.join(dir, f))
}

/** Every file the SPA reaches from its own code, and the imports that land nowhere. */
function walk() {
  const seen = new Set<string>(sources(spa).filter((f) => !f.startsWith(shared + path.sep)))
  const queue = [...seen]
  const unresolved: string[] = []
  while (queue.length) {
    const from = queue.pop() as string
    for (const spec of imports(from)) {
      const to = resolve(spec, from)
      if (to === null) {
        if (spec.startsWith('@/') || spec.startsWith('.'))
          unresolved.push(`${rel(spa, from)}: ${spec}`)
        continue
      }
      if (to.startsWith('swap:') || OUTSIDE.has(to) || seen.has(to)) continue
      seen.add(to)
      queue.push(to)
    }
  }
  return { reached: [...seen], unresolved }
}

// Walks every shared file's imports from disk: slow on a cold Windows cache, so 30 s per test.
describe('the screens shared by both admins', { timeout: 30_000 }, () => {
  const files = sources(shared)
  const name = (f: string) => rel(shared, f)
  const text = (f: string) => readFileSync(f, 'utf8')

  it('are what the SPA runs, and it needs nothing outside its own folder', () => {
    const { reached, unresolved } = walk()
    const inShared = reached.filter((f) => f.startsWith(shared + path.sep)).map(name)
    expect(inShared.length).toBeGreaterThan(3000)
    expect(inShared).toContain('components/home/dashboard-page.tsx')
    expect(reached.filter((f) => !f.startsWith(spa + path.sep)).map((f) => rel(spa, f))).toEqual([])
    expect(unresolved).toEqual([])
  })

  it('import each other through @/ or relative paths that stay in this folder', () => {
    const offenders = files.flatMap((f) =>
      imports(f)
        .filter((spec) => spec.startsWith('@/') || spec.startsWith('.'))
        .filter((spec) => {
          const to = resolve(spec, f)
          if (to === null) return true
          if (to.startsWith('swap:')) return !SHARED_MAY_IMPORT.has(to.slice(5))
          return !to.startsWith(shared + path.sep) && !OUTSIDE.has(to)
        })
        .map((spec) => `${name(f)}: ${spec}`),
    )
    expect(offenders).toEqual([])
  })

  it('import nothing from Next but through the wrappers', () => {
    const offenders = files
      .filter((f) => !NEXT_WRAPPERS.has(name(f)))
      .filter((f) => /from ['"](next\/[\w-]+|server-only)['"]/.test(text(f)))
      .map(name)
    expect(offenders).toEqual([])
  })

  it('hold no server action and no async server component', () => {
    const offenders = files
      .filter(
        (f) =>
          /^['"]use server['"]/m.test(text(f)) || /^export default async function/m.test(text(f)),
      )
      .map(name)
    expect(offenders).toEqual([])
  })
})
