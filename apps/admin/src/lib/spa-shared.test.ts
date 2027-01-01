import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * The files the admin SPA (apps/admin-spa) runs from this folder must be plain client code, so
 * they can leave the Next admin (handoff 2027-01-01-admin-spa-move, step 6). Walks the SPA's
 * import graph from apps/admin-spa/src the way its vite.config.ts resolves it (`@/` here,
 * `@spa/` there, relative paths; the modules it swaps for adapters are not followed) and checks
 * every file it reaches here.
 */
const src = path.resolve(import.meta.dirname, '..')
const spa = path.resolve(src, '../../admin-spa/src')

/** Swapped by the SPA for its adapters (`serverSwaps` in apps/admin-spa/vite.config.ts). */
const SWAPPED = new Set([
  'lib/api.ts',
  'lib/auth.ts',
  'lib/copy-server.ts',
  'lib/store-guard.ts',
  'lib/shell-data.ts',
  'lib/storefront-origin.ts',
  'lib/active-store-name.ts',
  'lib/platform-access.ts',
  'lib/navigation.ts',
  'components/layout/app-image.tsx',
])

/** The one shared wrapper that may import Next itself (the SPA aliases `next/link`). */
const NEXT_WRAPPERS = new Set(['components/layout/link.tsx'])

const EXTENSIONS = ['', '.ts', '.tsx', '/index.ts', '/index.tsx']
const IMPORT = /(?:import|export)[^'"]*?from\s*['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)/g

function file(base: string): string | null {
  for (const ext of EXTENSIONS) {
    const f = base + ext
    if (existsSync(f) && statSync(f).isFile()) return f
  }
  return null
}

function resolve(spec: string, from: string): string | null {
  if (spec.startsWith('@spa/')) return file(path.join(spa, spec.slice(5)))
  if (spec.startsWith('@/')) return file(path.join(src, spec.slice(2)))
  if (spec.startsWith('.')) return file(path.resolve(path.dirname(from), spec))
  return null
}

function sources(dir: string): string[] {
  return readdirSync(dir, { recursive: true, encoding: 'utf8' })
    .filter((f) => /\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f) && !f.includes('node_modules'))
    .map((f) => path.join(dir, f))
}

/** Every file here the SPA reaches, as a path under apps/admin/src. */
function reached(): string[] {
  const seen = new Set<string>(sources(spa))
  const queue = [...seen]
  while (queue.length) {
    const from = queue.pop() as string
    for (const m of readFileSync(from, 'utf8').matchAll(IMPORT)) {
      const to = resolve((m[1] ?? m[2]) as string, from)
      if (!to || seen.has(to)) continue
      if (SWAPPED.has(path.relative(src, to).replaceAll('\\', '/'))) continue
      seen.add(to)
      queue.push(to)
    }
  }
  return [...seen]
    .map((f) => path.relative(src, f).replaceAll('\\', '/'))
    .filter((f) => !f.startsWith('..'))
}

describe('files shared with the admin SPA', () => {
  const shared = reached()
  const text = (f: string) => readFileSync(path.join(src, f), 'utf8')

  it('are found (the walk still matches how the SPA imports them)', () => {
    expect(shared.length).toBeGreaterThan(3000)
    expect(shared).toContain('components/home/dashboard-page.tsx')
  })

  it('import nothing from Next but through the wrappers', () => {
    const offenders = shared.filter(
      (f) => !NEXT_WRAPPERS.has(f) && /from ['"](next\/[\w-]+|server-only)['"]/.test(text(f)),
    )
    expect(offenders).toEqual([])
  })

  it('hold no server action and no async server component', () => {
    const offenders = shared.filter(
      (f) =>
        /^['"]use server['"]/m.test(text(f)) || /^export default async function/m.test(text(f)),
    )
    expect(offenders).toEqual([])
  })

  it('reach no server module the SPA swaps (only the router and picture wrappers)', () => {
    const swapped = [...SWAPPED].filter(
      (m) => m !== 'lib/navigation.ts' && m !== 'components/layout/app-image.tsx',
    )
    const offenders = shared.filter((f) =>
      [...text(f).matchAll(IMPORT)].some((m) => {
        const to = resolve((m[1] ?? m[2]) as string, path.join(src, f))
        return to !== null && swapped.includes(path.relative(src, to).replaceAll('\\', '/'))
      }),
    )
    expect(offenders).toEqual([])
  })
})
