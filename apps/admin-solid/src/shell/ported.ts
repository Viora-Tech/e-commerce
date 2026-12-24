import { routes } from '@/lib/routes'

/** Admin paths this Solid build has screens for; every other sidebar link opens today's admin. */
const PORTED = [routes.orders.list()]

export function isPorted(href: string): boolean {
  const path = href.split('?')[0] ?? href
  return PORTED.some((p) => path === p || (path.startsWith(`${p}/`) && /^\/orders\/[0-9a-f-]{36}$/.test(path)))
}
