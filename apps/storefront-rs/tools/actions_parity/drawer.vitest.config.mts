import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { defineConfig } from 'vitest/config'

// Cart drawer parity (drawer.parity.test.ts) from a worktree with no node_modules: this
// branch's own source, other packages from the main checkout (read only). The test database has
// its own name (`commerce_test_rsdrawer`), migrated from this branch. The env file is loaded by
// the test helper, never read by hand. Run from the repo root:
//   RS_BIN=<built storefront-rs> TEST_WORKERS=1 node <main>/node_modules/vitest/vitest.mjs run
//     --config apps/storefront-rs/tools/actions_parity/drawer.vitest.config.mts
const MAIN = process.env.DRAWER_DEPS_ROOT ?? 'E:/Viora-Tech/e-commerce/main'
const ENV_TEST = process.env.DRAWER_ENV_TEST ?? `${MAIN}/.env.test`
const { loadTestEnv } = await import(pathToFileURL(`${MAIN}/packages/config/src/test-env.ts`).href)
loadTestEnv('rsdrawer', ENV_TEST)

const here = (p: string) => fileURLToPath(new URL(p, import.meta.url)).replaceAll('\\', '/')
const pkg = (p: string) => here(`../../../../packages/${p}`)

/** A bare import from this worktree: the same package's dependency in the main checkout. */
const mainDeps = {
  name: 'drawer-parity-main-deps',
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
    const found = await this.resolve(source, `${MAIN}/${m[1]}/package.json`, { ...opts, skipSelf: true })
    // The storefront's packages (next, react) for files outside it (the test, packages/*).
    return found ?? this.resolve(source, `${MAIN}/apps/storefront/package.json`, { ...opts, skipSelf: true })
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

/** One copy of next's request helpers, so the test's mock is the one the storefront code reads. */
const NEXT = `${MAIN}/apps/storefront/node_modules/next`

export default defineConfig({
  plugins: [mainDeps],
  root: here('.'),
  resolve: {
    alias: [
      { find: /^server-only$/, replacement: here('./server-only-stub.ts') },
      { find: /^next\/headers$/, replacement: `${NEXT}/headers.js` },
      { find: /^next\/cache$/, replacement: `${NEXT}/cache.js` },
      { find: /^@\/(.*)$/, replacement: `${here('../../../storefront/src')}/$1` },
    ],
  },
  test: {
    include: ['drawer.parity.test.ts'],
    globalSetup: [here('./global-setup.ts')],
    fileParallelism: false,
    maxWorkers: 1,
    setupFiles: [pkg('config/src/test-worker.ts'), here('./no-real-couriers.setup.ts')],
    testTimeout: 120000,
    hookTimeout: 180000,
  },
})
