import path from 'node:path'
import { tanstackRouter } from '@tanstack/router-plugin/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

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

export default defineConfig(({ mode }) => ({
  plugins: [
    // File routes in src/routes; each route's page code becomes its own chunk.
    tanstackRouter({ target: 'react', autoCodeSplitting: true }),
    react(),
  ],
  resolve: {
    alias: [
      { find: /^@spa\//, replacement: `${path.resolve(here, 'src')}/` },
      { find: /^@\//, replacement: `${admin}/` },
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
