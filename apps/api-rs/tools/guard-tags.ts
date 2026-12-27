/**
 * Import this FIRST (before anything that loads packages/api): a Bun loader plugin that tags each
 * procedure builder in packages/api/src/procedures with the guard it was made with, so a tool can
 * read a procedure's real guard from its middlewares (`guardOf`) instead of guessing from the source.
 * Only the tools' in-memory copy of those files changes; nothing on disk.
 */
import { plugin } from 'bun'

type Tagged = { '~orpc'?: { middlewares?: unknown[] } }
const TAGS = new WeakMap<object, string>()
const fmt = (p: unknown) => (Array.isArray(p) ? `[${p.join(', ')}]` : String(p))

;(globalThis as Record<string, unknown>).__apiGuardTag = (b: Tagged, kind: string, p?: unknown) => {
  const mws = b['~orpc']?.middlewares ?? []
  const last = mws.at(-1)
  if (last && typeof last === 'object') TAGS.set(last, p === undefined ? kind : `${kind}(${fmt(p)})`)
  else if (typeof last === 'function') TAGS.set(last, p === undefined ? kind : `${kind}(${fmt(p)})`)
  return b
}

const T = 'globalThis.__apiGuardTag'
const EDITS: Record<string, [RegExp | string, string][]> = {
  'store.ts': [
    ['return storeProcedureWith(permission, also)', `return ${T}(storeProcedureWith(permission, also), 'can', permission)`],
    ['return storeProcedureWith(permissions, also)', `return ${T}(storeProcedureWith(permissions, also), 'canAny', permissions)`],
    ['return detachedWith(permission)', `return ${T}(detachedWith(permission), 'canDetached', permission)`],
    ['export const storeProcedure = storeProcedureWith()', `export const storeProcedure = ${T}(storeProcedureWith(), 'storeProcedure')`],
    ['export const storeProcedureDetached = detachedWith(undefined)', `export const storeProcedureDetached = ${T}(detachedWith(undefined), 'storeProcedureDetached')`],
  ],
  'base.ts': [[/$/, `\n${T}(base, 'base');${T}(protectedProcedure, 'protectedProcedure');${T}(memberProcedure, 'memberProcedure');\n`]],
  'platform.ts': [[/$/, `\n${T}(platformProcedure, 'platformProcedure');\n`]],
}

plugin({
  name: 'api-guard-tags',
  setup(build) {
    build.onLoad({ filter: /packages[\\/]api[\\/]src[\\/]procedures[\\/](store|base|platform)\.ts$/ }, async ({ path }) => {
      let src = await Bun.file(path).text()
      const file = path.split(/[\\/]/).at(-1) as string
      for (const [from, to] of EDITS[file] ?? []) {
        if (typeof from === 'string' && !src.includes(from)) throw new Error(`guard-tags: ${file} no longer has "${from}"`)
        src = src.replace(from, to)
      }
      return { contents: src, loader: 'ts' }
    })
  },
})

/** The procedure's guard: its innermost tagged builder (`can(orders.read)`, `storeProcedure`, ...). */
export function guardOf(procedure: unknown): string | null {
  const mws = (procedure as Tagged)['~orpc']?.middlewares ?? []
  for (let i = mws.length - 1; i >= 0; i--) {
    const m = mws[i]
    if (m && (typeof m === 'object' || typeof m === 'function')) {
      const t = TAGS.get(m as object)
      if (t) return t
    }
  }
  return null
}
