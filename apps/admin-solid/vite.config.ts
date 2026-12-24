import { readFileSync } from 'node:fs'
import path from 'node:path'
import { defineConfig, type Plugin } from 'vite'
import solid from 'vite-plugin-solid'

/**
 * The admin as a SolidJS single-page app, built beside the React SPA (apps/admin-spa) so the
 * two can be compared. Screens are written in Solid (src/), but the plain TypeScript the admin
 * already has is imported straight from apps/admin/src (`@/...`): the copy files (data/*.ts and
 * the Hindi overlay), routes, formatters and order helpers. Workspace packages resolve to their
 * source through their own `exports` maps, without installing them (see `workspaceSource`).
 * /api/* goes to today's admin (3200) in dev, so sign-in, the session and oRPC are the real ones.
 */
const here = import.meta.dirname
const root = path.resolve(here, '../..')
const admin = path.resolve(root, 'apps/admin/src')
const ui = path.resolve(root, 'packages/ui/src')
const own = (p: string) => path.resolve(here, 'src', p)
const apiTarget = process.env.ADMIN_API_URL ?? 'http://localhost:3200'

/** React-only modules a reused admin file pulls in, swapped for Solid versions or stubs. */
const SWAPS: Record<string, string> = {
  [path.join(ui, 'lib/icon.tsx')]: own('ui/icon.tsx'),
  [path.join(ui, 'brand/social-logos.tsx')]: own('ui/social-logos.tsx'),
}

/**
 * Barrel subpaths a reused file imports for one small helper, pointed at the file that holds
 * it: the barrels pull in zod schemas and server code this app never runs.
 */
const NARROW: Record<string, string> = {
  '@commerce/core/inventory': path.join(root, 'packages/core/src/inventory/landed-cost.ts'),
}

/** Packages that are only imported for a constant or a pure helper: their source, no install. */
function workspaceSource(): Plugin {
  const cache = new Map<string, Record<string, string>>()
  const exportsOf = (pkg: string) => {
    let map = cache.get(pkg)
    if (!map) {
      const json = JSON.parse(readFileSync(path.join(root, 'packages', pkg, 'package.json'), 'utf8'))
      map = typeof json.exports === 'string' ? { '.': json.exports } : json.exports
      cache.set(pkg, map as Record<string, string>)
    }
    return map as Record<string, string>
  }
  return {
    name: 'workspace-source',
    enforce: 'pre',
    async resolveId(id, importer, options) {
      if (id.startsWith('@commerce/')) {
        if (process.env.TRACE_COMMERCE) console.log('[trace]', id, '<-', importer)
        if (NARROW[id]) return NARROW[id]
        const [, pkg, ...rest] = id.split('/')
        if (!pkg) return null
        const sub = rest.length ? `./${rest.join('/')}` : '.'
        const map = exportsOf(pkg)
        let target = map[sub]
        if (!target) {
          // Wildcard exports ("./shadcn/*": "./src/components/shadcn/*.tsx").
          for (const [key, value] of Object.entries(map)) {
            if (!key.endsWith('*')) continue
            const prefix = key.slice(0, -1)
            if (sub.startsWith(prefix)) target = value.replace('*', sub.slice(prefix.length))
          }
        }
        if (!target) return null
        const file = path.join(root, 'packages', pkg, target)
        return SWAPS[file] ?? file
      }
      if (importer && id.startsWith('.')) {
        const resolved = await this.resolve(id, importer, { ...options, skipSelf: true })
        if (resolved && SWAPS[path.normalize(resolved.id)]) return SWAPS[path.normalize(resolved.id)]
      }
      return null
    },
  }
}

export default defineConfig({
  // One tsconfig for every file: the reused packages' own tsconfigs extend a package that is
  // not installed here.
  tsconfig: path.join(here, 'tsconfig.json'),
  plugins: [workspaceSource(), solid()],
  resolve: {
    alias: [
      { find: /^~\//, replacement: `${own('')}/` },
      { find: /^@\//, replacement: `${admin}/` },
    ],
    // Reused files live outside this app: their bare imports resolve from here.
    dedupe: ['solid-js', '@orpc/client', 'clsx', 'tailwind-merge', '@hugeicons/core-free-icons'],
  },
  server: {
    port: 3400,
    strictPort: true,
    proxy: {
      // Better Auth checks Origin against the admin's own address: requests come from 3400.
      '/api': {
        target: apiTarget,
        changeOrigin: true,
        configure: (proxy) =>
          proxy.on('proxyReq', (req) => {
            if (req.getHeader('origin')) req.setHeader('origin', apiTarget)
          }),
      },
      '/uploads': apiTarget,
    },
    fs: { allow: [root] },
  },
  build: { outDir: 'dist', sourcemap: false, target: 'es2022', manifest: true },
})
