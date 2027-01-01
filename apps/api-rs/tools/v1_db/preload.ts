/**
 * The `courier_parcels_db/preload.ts` resolver for the `/api/v1` tools (`v1_list.ts`,
 * `v1_parity.ts`), plus the admin's `@/` alias (`apps/admin/src`) and a stub for `server-only`
 * (which throws outside a React server build). Runs the TS code of this checkout
 * (`PARCELS_WT`) with the installed packages of another (`PARCELS_SPA`, read only). Every TS file
 * of `PARCELS_WT` is loaded with its imports pointed at files: `@commerce/<name>` at
 * `PARCELS_WT/packages/<name>` (or `integrations/<name>`) through its package.json `exports`,
 * any other package at the same package's install in `PARCELS_SPA` (else its root). Bun's
 * runtime plugins do not resolve bare imports (`onResolve`), so the sources are rewritten.
 *
 *   bun --no-env-file --preload ./v1_db/preload.ts ./v1_parity.ts
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { plugin } from 'bun'

const slash = (p: string) => p.replace(/\\/g, '/')
const WT = slash(process.env.PARCELS_WT ?? '')
const SPA = slash(process.env.PARCELS_SPA ?? '')
if (!WT || !SPA) throw new Error('PARCELS_WT and PARCELS_SPA must be set')

type Pkg = { dir: string; exports: unknown; main?: string }
const packages = new Map<string, Pkg>()
for (const root of ['packages', 'integrations']) {
  const base = join(WT, root)
  if (!existsSync(base)) continue
  for (const name of readdirSync(base)) {
    const file = join(base, name, 'package.json')
    if (!existsSync(file)) continue
    const json = JSON.parse(readFileSync(file, 'utf8'))
    packages.set(json.name, { dir: slash(join(base, name)), exports: json.exports, main: json.main })
  }
}

function target(entry: unknown): string | undefined {
  if (typeof entry === 'string') return entry
  if (entry && typeof entry === 'object') {
    const e = entry as Record<string, unknown>
    return target(e.bun ?? e.import ?? e.default ?? e.types)
  }
  return undefined
}

/** `@commerce/<name>[/sub]` as a file of `PARCELS_WT`. */
export function commerceFile(spec: string): string | undefined {
  const parts = spec.split('/')
  const pkg = packages.get(`${parts[0]}/${parts[1]}`)
  if (!pkg) return undefined
  const sub = parts.length > 2 ? `./${parts.slice(2).join('/')}` : '.'
  const exp = pkg.exports
  let rel: string | undefined
  if (typeof exp === 'string') rel = sub === '.' ? exp : undefined
  else if (exp && typeof exp === 'object') rel = target((exp as Record<string, unknown>)[sub])
  if (!rel && sub === '.') rel = pkg.main ?? './src/index.ts'
  if (!rel) throw new Error(`no export ${sub} in ${spec}`)
  return slash(join(pkg.dir, rel))
}

/** Any other package, from where `importer` (a file of `PARCELS_WT`) sits in `PARCELS_SPA`. */
export function installedFile(spec: string, importer: string): string | undefined {
  const rest = slash(importer).slice(WT.length).split('/').filter(Boolean)
  const own = rest.length >= 2 ? join(SPA, rest[0] as string, rest[1] as string) : SPA
  for (const dir of [own, SPA]) {
    try {
      return slash(Bun.resolveSync(spec, dir))
    } catch {}
  }
  return undefined
}

/** `server-only`: an empty module (the real one throws outside a React server build). */
const STUB = slash(join(import.meta.dir, 'server-only.ts'))

/** `@/x` → `PARCELS_WT/apps/admin/src/x(.ts|.tsx|/index.ts)`. */
function adminFile(spec: string): string {
  const base = join(WT, 'apps/admin/src', spec.slice(2))
  for (const f of [`${base}.ts`, `${base}.tsx`, join(base, 'index.ts'), base]) {
    if (existsSync(f) && statSync(f).isFile()) return slash(f)
  }
  return slash(`${base}.ts`)
}

const escaped = WT.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\//g, '[\\\\/]')
const IMPORT = /(\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)(['"])([^'"\n]+)\2/g

plugin({
  name: 'v1-wt',
  setup(build) {
    build.onLoad({ filter: new RegExp(`^${escaped}[\\\\/].*\\.(ts|tsx|mts)$`, 'i') }, (args) => {
      const text = readFileSync(args.path, 'utf8')
      const contents = text.replace(IMPORT, (all, head: string, q: string, spec: string) => {
        if (spec.startsWith('.') || spec.startsWith('/') || /^[A-Za-z]:/.test(spec)) return all
        if (spec.startsWith('node:') || spec.startsWith('bun:') || spec === 'bun') return all
        if (spec === 'server-only') return `${head}${q}${STUB}${q}`
        if (spec.startsWith('@/')) return `${head}${q}${adminFile(spec)}${q}`
        const file = spec.startsWith('@commerce/')
          ? commerceFile(spec)
          : installedFile(spec, args.path)
        return file ? `${head}${q}${file}${q}` : all
      })
      if (!args.path.endsWith('.tsx')) return { contents, loader: 'ts' }
      // JSX imports its runtime from where the file sits: point it at the installed React.
      const react = installedFile('react/package.json', args.path)?.replace(/\/package\.json$/, '')
      return { contents: `/** @jsxImportSource ${react} */\n${contents}`, loader: 'tsx' }
    })
  },
})
