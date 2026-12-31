// Bun preload: run the worktree's packages with the main checkout's node_modules (read-only).
// Static imports skip runtime onResolve, so onLoad rewrites each bare specifier of a worktree
// source file to the absolute file it resolves to from the same folder in the main checkout;
// a result inside the main checkout's own packages points back at the worktree's copy.

import { existsSync, readFileSync } from 'node:fs'
import { plugin } from 'bun'

const WT = (process.env.WT ?? '').replaceAll('\\', '/')
const MAIN = (process.env.MAIN ?? '').replaceAll('\\', '/')
const esc = WT.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&').replace(/\\\//g, '[\\\\/]')

import { readdirSync } from 'node:fs'

const PKGS = new Map<string, string>()
for (const top of ['packages', 'integrations', 'apps']) {
  if (!existsSync(`${WT}/${top}`)) continue
  for (const d of readdirSync(`${WT}/${top}`)) {
    const pj = `${WT}/${top}/${d}/package.json`
    if (existsSync(pj)) PKGS.set(JSON.parse(readFileSync(pj, 'utf8')).name, `${WT}/${top}/${d}`)
  }
}
function selfRef(spec: string): string | null {
  const m = spec.match(/^(@[^/]+\/[^/]+)(\/.*)?$/)
  const dir = m ? PKGS.get(m[1] as string) : undefined
  if (!dir) return null
  const pj = JSON.parse(readFileSync(`${dir}/package.json`, 'utf8'))
  const sub = `.${m?.[2] ?? ''}`
  let e =
    pj.exports?.[sub] ?? (sub === '.' && typeof pj.exports === 'string' ? pj.exports : undefined)
  if (e === undefined && pj.exports) {
    for (const [k, v] of Object.entries(pj.exports)) {
      if (
        k.includes('*') &&
        sub.startsWith(k.split('*')[0] as string) &&
        sub.endsWith(k.split('*')[1] as string)
      ) {
        const mid = sub.slice(
          (k.split('*')[0] as string).length,
          sub.length - (k.split('*')[1] as string).length,
        )
        e = JSON.parse(JSON.stringify(v).replaceAll('*', mid))
      }
    }
  }
  while (e && typeof e === 'object')
    e = e.bun ?? e.import ?? e.default ?? e.types ?? Object.values(e)[0]
  if (typeof e !== 'string') e = sub === '.' ? (pj.module ?? pj.main ?? 'index.ts') : null
  return e ? `${dir}/${e.replace(/^\.\//, '')}` : null
}
function fix(spec: string, file: string): string {
  if (!/^[@a-zA-Z]/.test(spec) || spec.includes(':')) return spec
  const own = selfRef(spec)
  if (own) return own
  const dir = MAIN + file.slice(WT.length, file.lastIndexOf('/') + 1)
  let r: string
  try {
    r = Bun.resolveSync(spec, dir).replaceAll('\\', '/')
  } catch {
    return spec
  }
  if (r.startsWith(`${MAIN}/`) && !r.includes('/node_modules/')) {
    const w = WT + r.slice(MAIN.length)
    if (existsSync(w)) return w
    // the worktree may have a file the main checkout lacks: try the same package path
  }
  return r
}
plugin({
  name: 'wt-load',
  setup(build) {
    build.onLoad({ filter: new RegExp(`^${esc}[\\\\/].*\\.(ts|tsx|js|mjs)$`) }, (args) => {
      const file = args.path.replaceAll('\\', '/')
      if (file.includes('/node_modules/')) return undefined
      let src = readFileSync(args.path, 'utf8')
      src = src.replace(
        /(\bfrom\s*|\bimport\s*\(\s*|\bimport\s+|\brequire\s*\(\s*)(['"])([^'"\n]+)\2/g,
        (_m, pre, q, spec) => `${pre}${q}${fix(spec, file)}${q}`,
      )
      if (file.endsWith('.tsx')) {
        const rt = fix('react/jsx-runtime', file)
        if (rt !== 'react/jsx-runtime')
          src = `/** @jsxImportSource ${rt.replace(/[\\/]jsx-runtime(\.[a-z]+)?$/, '')} */\n${src}`
      }
      return {
        contents: src,
        loader: file.endsWith('.tsx') ? 'tsx' : file.endsWith('.ts') ? 'ts' : 'js',
      }
    })
  },
})
