import fs from 'node:fs'
import path from 'node:path'
import { tanstackRouter } from '@tanstack/router-plugin/vite'
import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'

/**
 * The admin as a static single-page app. Pages and components are imported straight from
 * apps/admin/src (`@/...`), so one copy of each screen serves both admins while they run side
 * by side. Next-only modules are swapped for small adapters (src/adapters, one file each).
 * The API stays where it is: /api/* (oRPC at /api/rpc, Better Auth at /api/auth) goes to the
 * admin server in dev, and to whatever serves the API in production (TS today, api-rs later).
 */
const here = import.meta.dirname
const admin = path.resolve(here, '../admin/src')
const adapter = (name: string) => path.resolve(here, 'src/adapters', name)
// Where /api/* is answered: today's admin on 3200 unless ADMIN_API_URL points elsewhere.
const apiTarget = process.env.ADMIN_API_URL ?? 'http://localhost:3200'

/**
 * Server-only admin modules the Next server pages read through, swapped for browser versions
 * (src/adapters/server) wherever they are imported from, `@/lib/...` or a relative path. This is
 * what lets a Next server page run in a route loader (src/lib/server-page.ts).
 */
const serverSwaps: Record<string, string> = {
  'lib/api.ts': 'server/api.ts',
  'lib/auth.ts': 'server/auth.ts',
  'lib/copy-server.ts': 'server/copy-server.ts',
  'lib/store-guard.ts': 'server/store-guard.ts',
  'lib/shell-data.ts': 'server/shell-data.ts',
  'lib/storefront-origin.ts': 'server/storefront-origin.ts',
  'lib/active-store-name.ts': 'server/active-store-name.ts',
  'lib/platform-access.ts': 'server/platform-access.ts',
  'app/oauth/authorize/actions.ts': 'server/oauth-consent-actions.ts',
  // Not a server module: the router calls shared screens make (apps/admin/src/lib/navigation.ts
  // re-exports next/navigation in the Next admin). Here they run on TanStack Router.
  'lib/navigation.ts': 'next-navigation.ts',
  // Nor this: the picture wrapper shared screens use (next/image in the Next admin).
  'components/layout/app-image.tsx': 'next-image.tsx',
}

/**
 * Wraps every async server component in apps/admin (not pages or layouts, which the route loader
 * calls itself) with `serverComponent` (src/lib/server-component.ts), so it renders once in the
 * browser instead of starting its reads again on every render.
 */
const asyncServerComponents: Plugin = {
  name: 'admin-spa:async-server-components',
  enforce: 'pre',
  transform(code, id) {
    if (!id.startsWith(admin.replaceAll('\\', '/')) && !id.startsWith(admin)) return null
    if (!id.endsWith('.tsx') || /[\\/](page|layout)\.tsx$/.test(id)) return null
    const match = code.match(/^export default async function ([A-Z]\w*)\(/m)
    if (!match) return null
    const name = match[1]
    const body = code.replace(match[0], `async function ${name}__server(`)
    return `${body}
import { serverComponent as __serverComponent } from '@spa/lib/server-component'
export default __serverComponent(${name}__server, ${JSON.stringify(path.relative(admin, id))})
`
  },
}

const swapServerModules: Plugin = {
  name: 'admin-spa:swap-server-modules',
  enforce: 'pre',
  async resolveId(source, importer, options) {
    if (!importer || source.startsWith('\0')) return null
    const resolved = await this.resolve(source, importer, { ...options, skipSelf: true })
    if (!resolved) return null
    const swap = serverSwaps[path.relative(admin, resolved.id).replaceAll('\\', '/')]
    return swap ? adapter(swap) : null
  },
}

/**
 * The Next admin's public folder (app icons, courier and payment logos, EMI logos, flags, fonts,
 * theme and section previews) is referenced by absolute paths like `/app-icons/x.svg` from the
 * shared pages. Serve it in dev and copy it into dist on build, so those pictures are not missing.
 * Our own public/ files win when both have the same name.
 */
const adminPublic = path.resolve(here, '../admin/public')
const nextPublic: Plugin = {
  name: 'admin-next-public',
  configureServer(server) {
    server.middlewares.use((req, res, next) => {
      const url = decodeURIComponent((req.url ?? '').split('?')[0] ?? '')
      const file = path.join(adminPublic, path.normalize(url))
      if (url === '/' || !file.startsWith(adminPublic) || !fs.existsSync(file) || !fs.statSync(file).isFile()) return next()
      const type: Record<string, string> = { '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.woff2': 'font/woff2', '.js': 'text/javascript', '.json': 'application/json' }
      res.setHeader('content-type', type[path.extname(file).toLowerCase()] ?? 'application/octet-stream')
      fs.createReadStream(file).pipe(res)
    })
  },
  closeBundle() {
    fs.cpSync(adminPublic, path.resolve(here, 'dist'), { recursive: true, force: false, errorOnExist: false })
  },
}

export default defineConfig(({ mode }) => ({
  plugins: [
    nextPublic,
    // File routes in src/routes; each route's page code becomes its own chunk.
    // Pending screens too (the default leaves them in the route tree, so every page's skeleton,
    // and what it imports, would load with the first page).
    tanstackRouter({
      target: 'react',
      autoCodeSplitting: true,
      codeSplittingOptions: {
        defaultBehavior: [
          ['component'],
          ['errorComponent'],
          ['notFoundComponent'],
          ['pendingComponent'],
        ],
      },
    }),
    swapServerModules,
    asyncServerComponents,
    react(),
  ],
  resolve: {
    alias: [
      { find: /^@spa\//, replacement: `${path.resolve(here, 'src')}/` },
      { find: /^@\//, replacement: `${admin}/` },
      // The admin's own copy (this app does not list @orpc/client itself).
      { find: /^@orpc\/client$/, replacement: path.resolve(admin, '../node_modules/@orpc/client') },
      { find: /^@orpc\/server$/, replacement: adapter('server/orpc-server.ts') },
      { find: /^next\/cache$/, replacement: adapter('server/next-cache.ts') },
      { find: /^next\/headers$/, replacement: adapter('server/next-headers.ts') },
      { find: /^next\/navigation$/, replacement: adapter('next-navigation.ts') },
      { find: /^next\/link$/, replacement: adapter('next-link.tsx') },
      { find: /^next\/image$/, replacement: adapter('next-image.tsx') },
      { find: /^next\/dynamic$/, replacement: adapter('next-dynamic.tsx') },
      { find: /^server-only$/, replacement: adapter('server-only.ts') },
      // Node built-ins some shared packages import at the top (see src/adapters/node).
      { find: /^node:(http|https|zlib|crypto)$/, replacement: `${adapter('node')}/$1.ts` },
    ],
    // One copy of each, whichever app's file imports it (nuqs's context must match its adapter).
    dedupe: ['react', 'react-dom', 'nuqs', '@tanstack/react-router', '@tanstack/react-query'],
  },
  define: {
    'process.env.NODE_ENV': JSON.stringify(mode === 'production' ? 'production' : 'development'),
    'process.env.NEXT_PUBLIC_WORKER_URL': JSON.stringify(process.env.VITE_WORKER_URL ?? ''),
  },
  server: {
    port: 3300,
    strictPort: true,
    proxy: { '/api': { target: apiTarget, changeOrigin: false }, '/uploads': apiTarget },
    fs: { allow: [path.resolve(here, '../..')] },
  },
  // manifest.json lets scripts/bundle-report.ts add up what each page downloads.
  build: { outDir: 'dist', sourcemap: false, manifest: true, chunkSizeWarningLimit: 1024 },
}))
