import fs from 'node:fs'
import path from 'node:path'
import { tanstackRouter } from '@tanstack/router-plugin/vite'
import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'

/**
 * The admin as a static single-page app. Pages and components live in src/shared (`@/...`), and
 * the Next admin imports the same files, so one copy of each screen serves both admins while they
 * run side by side. Next-only modules are swapped for small adapters (src/adapters, one file each).
 * The API stays where it is: /api/* (oRPC at /api/rpc, Better Auth at /api/auth) goes to the
 * admin server in dev, and to whatever serves the API in production (TS today, api-rs later).
 */
const here = import.meta.dirname
const shared = path.resolve(here, 'src/shared')
const adapter = (name: string) => path.resolve(here, 'src/adapters', name)
// Where /api/* is answered: today's admin on 3200 unless ADMIN_API_URL points elsewhere.
const apiTarget = process.env.ADMIN_API_URL ?? 'http://localhost:3200'

/**
 * Server-only admin modules a few of this app's own route files read (the member's language, the
 * shop's address), swapped for browser versions (src/adapters/server). Shared screens import none
 * of them (src/shared/lib/spa-shared.test.ts).
 */
const serverSwaps: Record<string, string> = {
  'lib/copy-server': 'server/copy-server.ts',
  'lib/storefront-origin': 'server/storefront-origin.ts',
  'lib/active-store-name': 'server/active-store-name.ts',
  // Not a server module: the router calls shared screens make (apps/admin/src/lib/navigation.ts
  // re-exports next/navigation in the Next admin). Here they run on TanStack Router.
  'lib/navigation': 'next-navigation.ts',
  // Nor this: the picture wrapper shared screens use (next/image in the Next admin).
  'components/layout/app-image': 'next-image.tsx',
}

/**
 * `@/...`: the swapped modules above, else the screens both admins share (src/shared; the Next
 * admin reads them through its tsconfig `paths`). Same order as this app's tsconfig `paths`.
 */
const sharedAlias: Plugin = {
  name: 'admin-spa:shared-alias',
  enforce: 'pre',
  async resolveId(source, importer, options) {
    if (!source.startsWith('@/')) return null
    const rest = source.slice(2)
    const swap = serverSwaps[rest.replace(/\.tsx?$/, '')]
    if (swap) return adapter(swap)
    return this.resolve(path.join(shared, rest), importer, { ...options, skipSelf: true })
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

/** A package under node_modules (bun's `.bun/<pkg>@<v>/node_modules/<pkg>` layout included). */
const pkg = (names: string) => new RegExp(`[\\\\/]node_modules[\\\\/](?:${names})[\\\\/]`)

/** Only modules the entry imports statically (what the first load needs). */
const INITIAL: ['$initial'] = ['$initial']

/**
 * How the build groups code into files (Rolldown `codeSplitting`). Left alone it made ~190 files
 * for the entry and ~245 for the first admin page, many of a few hundred bytes, each its own
 * request. Now what the first load needs (`$initial`: the entry's static imports) sits in a few
 * stable files by kind, so a deploy that changes only app code keeps react, the router and the
 * UI kit cached. Charts are one file that only chart pages fetch. Other lazy page code (the
 * editor, rich text, dates) keeps Rolldown's own splitting: tried as one group per library, each
 * group also took the small modules it shares with list pages, so the Customers list ended up
 * loading the whole page editor (+20% bytes).
 */
const CHUNK_GROUPS = [
  // First-load files, captured first so a lazy group below never takes a module the entry needs
  // (recharts imports clsx too; clsx must stay in `ui`).
  { name: 'react', test: pkg('react|react-dom|scheduler'), priority: 90 },
  {
    name: 'router',
    test: pkg('@tanstack|nuqs|seroval|seroval-plugins|tiny-invariant|tiny-warning'),
    tags: INITIAL,
    priority: 80,
  },
  {
    name: 'ui',
    test: pkg(
      '@base-ui|@base-ui-components|@floating-ui|lucide-react|sonner|cmdk|motion|motion-dom|motion-utils|framer-motion|class-variance-authority|clsx|tailwind-merge|vaul|input-otp',
    ),
    tags: INITIAL,
    priority: 70,
  },
  { name: 'vendor', test: /[\\/]node_modules[\\/]/, tags: INITIAL, priority: 60 },
  // The admin's own first-load code (this app, the shared screens and workspace packages).
  { name: 'app', tags: INITIAL, priority: 50 },
  // Only pages that draw a chart load this.
  {
    name: 'charts',
    test: pkg(
      'recharts|recharts-scale|d3-[a-z-]+|victory-vendor|internmap|decimal\\.js-light|react-smooth',
    ),
    priority: 40,
  },
]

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
        // The admin shell and its first-load placeholder ship with the entry: every admin
        // address needs both, and split out they were a second round trip (entry, then the
        // shell's chunks) before even the placeholder could draw.
        splitBehavior: ({ routeId }) => (routeId === '/_admin' ? [['errorComponent']] : undefined),
      },
    }),
    sharedAlias,
    react(),
  ],
  resolve: {
    alias: [
      { find: /^@spa\//, replacement: `${path.resolve(here, 'src')}/` },
      { find: /^@orpc\/server$/, replacement: adapter('server/orpc-server.ts') },
      { find: /^next\/cache$/, replacement: adapter('server/next-cache.ts') },
      { find: /^next\/headers$/, replacement: adapter('server/next-headers.ts') },
      { find: /^next\/navigation$/, replacement: adapter('next-navigation.ts') },
      { find: /^next\/link$/, replacement: adapter('next-link.tsx') },
      { find: /^next\/image$/, replacement: adapter('next-image.tsx') },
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
  build: {
    outDir: 'dist',
    sourcemap: false,
    manifest: true,
    chunkSizeWarningLimit: 1024,
    // Vite adds <link rel="modulepreload"> for every file the entry imports (the default), so
    // the few chunks below start downloading together with the entry.
    rolldownOptions: { output: { codeSplitting: { groups: CHUNK_GROUPS } } },
  },
}))
