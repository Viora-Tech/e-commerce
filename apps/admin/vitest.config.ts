import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig, type Plugin } from 'vitest/config'

const src = fileURLToPath(new URL('./src', import.meta.url))
// The screens both admins share (apps/admin-spa/src/shared); their tests run here.
const shared = fileURLToPath(new URL('../admin-spa/src/shared', import.meta.url))

/** The same `@/` as tsconfig `paths`: this app's src first, then the shared screens. */
const atAlias: Plugin = {
  name: 'admin:at-alias',
  enforce: 'pre',
  async resolveId(source, importer, options) {
    if (!source.startsWith('@/')) return null
    for (const root of [src, shared]) {
      const resolved = await this.resolve(path.join(root, source.slice(2)), importer, {
        ...options,
        skipSelf: true,
      })
      if (resolved) return resolved
    }
    return null
  },
}

export default defineConfig({
  plugins: [atAlias],
  // tsconfig keeps JSX for Next (`jsx: preserve`); copy files reach icon components through
  // `data/hi`, so tests compile JSX themselves.
  oxc: { jsx: { runtime: 'automatic' } },
  // Component tests (`*.test.tsx`) opt into a DOM with `// @vitest-environment jsdom`;
  // `test/dom.ts` adds what jsdom lacks and unmounts after each test.
  test: {
    include: [
      'src/**/*.test.ts',
      'src/**/*.test.tsx',
      '../admin-spa/src/shared/**/*.test.ts',
      '../admin-spa/src/shared/**/*.test.tsx',
    ],
    setupFiles: ['./test/dom.ts'],
  },
})
