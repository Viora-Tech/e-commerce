import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

// Account plain forms parity (account.parity.test.ts) on a scratch database copy: no env file is
// loaded; DATABASE_URL (the `app` login on the copy), REDIS_URL and RS_BIN come from the shell.
const pkg = (p: string) =>
  fileURLToPath(new URL(`../../../../packages/${p}`, import.meta.url)).replaceAll('\\', '/')

/** This worktree has no node_modules: a package's own dependency is looked up from the same
 * package in the main checkout (read only), e.g. `uuid` for packages/db. */
const MAIN = process.env.FORMS_DEPS_ROOT ?? 'E:/Viora-Tech/e-commerce/main'
const mainDeps = {
  name: 'account-parity-main-deps',
  enforce: 'pre' as const,
  async resolveId(this: any, source: string, importer: string | undefined, opts: object) {
    const ours = commercePackage(source)
    if (ours) return ours
    if (!importer || source.startsWith('.') || source.startsWith('/') || /^[A-Za-z]:/.test(source)) return null
    if (source.startsWith('\0') || source.startsWith('virtual:')) return null
    const own = await this.resolve(source, importer, { ...opts, skipSelf: true })
    if (own) return own
    const m = importer.replaceAll('\\', '/').match(/\/worktrees\/[^/]+\/((?:packages|apps)\/[^/]+)\//)
    if (!m) return null
    return this.resolve(source, `${MAIN}/${m[1]}/package.json`, { ...opts, skipSelf: true })
  },
}

/** `@commerce/<pkg>[/<sub>]` → this worktree's file, by the package's own `exports` map. */
function commercePackage(source: string): string | null {
  const m = /^@commerce\/([^/]+)(\/.+)?$/.exec(source)
  if (!m) return null
  const dir = pkg(m[1] as string)
  if (!existsSync(`${dir}/package.json`)) return null
  const exportsMap = JSON.parse(readFileSync(`${dir}/package.json`, 'utf8')).exports ?? {}
  const want = `.${m[2] ?? ''}`
  const pick = (v: unknown): string | null =>
    typeof v === 'string'
      ? v
      : v && typeof v === 'object'
        ? pick((v as Record<string, unknown>).import ?? (v as Record<string, unknown>).default)
        : null
  let target = pick(exportsMap[want])
  if (!target) {
    for (const [k, v] of Object.entries(exportsMap)) {
      if (!k.endsWith('*') || !want.startsWith(k.slice(0, -1))) continue
      const t = pick(v)
      if (t) target = t.replace('*', want.slice(k.length - 1))
    }
  }
  return target ? `${dir}/${target.replace(/^\.\//, '')}` : null
}

export default defineConfig({
  plugins: [mainDeps],
  root: fileURLToPath(new URL('.', import.meta.url)),
  resolve: {
    alias: [
      { find: /^server-only$/, replacement: fileURLToPath(new URL('./server-only-stub.ts', import.meta.url)) },
      // This branch's own packages, not whatever another checkout links in node_modules.
      { find: /^@commerce\/core\/contracts$/, replacement: pkg('core/src/contracts/client.ts') },
      { find: /^@commerce\/core$/, replacement: pkg('core/src/index.ts') },
      { find: /^@commerce\/db$/, replacement: pkg('db/src/index.ts') },
    ],
  },
  test: {
    include: ['account.parity.test.ts'],
    fileParallelism: false,
    testTimeout: 120000,
    hookTimeout: 120000,
  },
})
