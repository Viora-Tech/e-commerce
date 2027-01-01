import { readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * Areas whose screens are already off Next (see lib/navigation.ts). They are shared with the
 * admin SPA, so a direct `next/navigation`, `next/link`, `next/image` or `next/dynamic` import here
 * would tie them back to Next. Add a folder (or a single file) once its area is converted.
 */
const CONVERTED = [
  // Orders
  'components/orders',
  'components/drafts',
  'components/returns',
  'components/shipments',
  'components/abandoned',
  // Shell
  'components/account',
  'components/admin-frame.tsx',
  'components/admin-sidebar.tsx',
  'components/assistant',
  'components/auth',
  'components/home',
  'components/invitations',
  'components/layout',
  'components/navigation',
  'components/onboarding',
  'components/platform',
  'components/states',
  'components/table',
  'hooks',
  // Apps
  'components/apps',
  // Settings
  'components/billing',
  'components/documents',
  'components/domains',
  'components/mcp',
  'components/notifications',
  'components/settings',
  'components/staff',
  // Sales channels
  'components/inbox',
  'components/sales-channels',
  // Growth
  'components/analytics',
  'components/automations',
  'components/discounts',
  'components/gift-cards',
  'components/growth',
  // Payments
  'components/payments',
  // Customers
  'components/companies',
  'components/contracts',
  'components/customers',
  // Catalog
  'components/catalogs',
  'components/collections',
  'components/markets',
  'components/products',
  'components/rollouts',
  'components/shipping-zones',
  // Stock
  'components/inbound-shipments',
  'components/preorders',
  'components/purchase-orders',
  'components/serials',
  'components/suppliers',
  'components/transfers',
  // Online store
  'components/blog',
  'components/media',
  'components/metaobjects',
  'components/online-store',
  'components/seo',
  'components/themes',
  // Page bodies the SPA imports from app/
  'app/(admin)/customers/customers-page.tsx',
  'app/(admin)/orders/orders-page.tsx',
  'app/(admin)/orders/returns/returns-page.tsx',
  'app/(admin)/products/products-page.tsx',
  'app/(admin)/stock/inventory/inventory-page.tsx',
  'app/(admin)/stock/serial-numbers/serials-page.tsx',
  'app/(admin)/stock/transfers/transfers-page.tsx',
  // Preferences
  'components/preferences',
]

/** The wrappers themselves: the one place each Next import is allowed. */
const WRAPPERS = new Set([
  'components/layout/link.tsx',
  'components/layout/app-image.tsx',
  'lib/navigation.ts',
])

const NEXT_IMPORT = /from ['"]next\/(navigation|link|image|dynamic)['"]/

const src = path.resolve(import.meta.dirname, '..')

/** Every non-test source file under a folder, or the file itself. */
function sources(entry: string): string[] {
  if (statSync(path.join(src, entry)).isFile()) return [entry]
  return readdirSync(path.join(src, entry), { recursive: true, encoding: 'utf8' })
    .filter((f) => /\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f))
    .map((f) => path.join(entry, f).replaceAll('\\', '/'))
}

/**
 * Files the admin SPA never runs, so they may keep Next imports: Next's own route files (pages,
 * layouts, API routes; the SPA has its own routes in apps/admin-spa/src/routes) and the Next
 * server modules the Next pages read through (the SPA swaps three of them for adapters,
 * `serverSwaps` in apps/admin-spa/vite.config.ts; lib/spa-shared.test.ts keeps the rest out).
 */
const NEXT_ONLY_FILE = /^app\/.*\/(page|layout|route)\.tsx?$/
const SWAPPED_BY_SPA = new Set([
  'lib/api.ts',
  'lib/auth.ts',
  'lib/copy-server.ts',
  'lib/store-guard.ts',
  'lib/shell-data.ts',
  'lib/storefront-origin.ts',
  'lib/active-store-name.ts',
  'lib/platform-access.ts',
])

describe('screens moved off Next', () => {
  it('import the router from @/lib/navigation, links and pictures from components/layout, lazy parts from @/lib/lazy-part', () => {
    const offenders = CONVERTED.flatMap(sources).filter(
      (f) => !WRAPPERS.has(f) && NEXT_IMPORT.test(readFileSync(path.join(src, f), 'utf8')),
    )
    expect(offenders).toEqual([])
  })

  it('no file the admin SPA reaches imports next/navigation, next/link, next/image or next/dynamic', () => {
    const offenders = sources('.')
      .map((f) => f.replace(/^\.\//, ''))
      .filter((f) => !WRAPPERS.has(f) && !SWAPPED_BY_SPA.has(f) && !NEXT_ONLY_FILE.test(f))
      .filter((f) => NEXT_IMPORT.test(readFileSync(path.join(src, f), 'utf8')))
    expect(offenders).toEqual([])
  })
})
