import {
  createRootRoute,
  createRoute,
  createRouter,
  lazyRouteComponent,
  Outlet,
  redirect,
} from '@tanstack/solid-router'
import { ORDER_LIST_FILTERS, type OrderListFilter } from '@/data/orders'
import { parseRowsPerPage } from '@/lib/rows-per-page'
import { auth } from '~/lib/auth'
import { sessionQuery, storesQuery } from '~/lib/shell-data'
import { queryClient } from '~/lib/query'

/**
 * Code-based routes (no router plugin, no generated file). Each screen is its own chunk
 * (`lazyRouteComponent`), like Next's per-page code splitting.
 */
const rootRoute = createRootRoute({ component: () => <Outlet /> })

const loginRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/login',
  validateSearch: (s: Record<string, unknown>): { next?: string } =>
    typeof s.next === 'string' && s.next.startsWith('/') ? { next: s.next } : {},
  component: lazyRouteComponent(() => import('~/pages/login')),
})

/** The signed-in frame: sidebar, top bar and the content panel. */
const shellRoute = createRoute({
  getParentRoute: () => rootRoute,
  id: 'shell',
  // Signed out: the sign-in page, then back here (the Next admin's layout does the same).
  beforeLoad: async ({ location }) => {
    const session = await queryClient.ensureQueryData(sessionQuery()).catch(() => null)
    if (!session) throw redirect({ to: '/login', search: { next: location.href } })
    if (session.session.activeOrganizationId) return
    // No store picked yet. One store: pick it, as the Next admin's SelectStore does. Several:
    // the Next admin's store picker (not ported).
    const stores = await queryClient.ensureQueryData(storesQuery())
    if (stores.length !== 1 || !stores[0]) {
      window.location.assign('http://localhost:3200/select-store')
      return
    }
    await auth.setActiveStore(stores[0].id)
    await queryClient.invalidateQueries({ queryKey: ['session'] })
  },
  component: lazyRouteComponent(() => import('~/shell/admin-frame')),
})

const homeRoute = createRoute({
  getParentRoute: () => shellRoute,
  path: '/',
  beforeLoad: () => {
    // Only the Orders area is ported: Home opens it.
    throw redirect({ to: '/orders' })
  },
})

export type OrdersSearch = {
  status?: OrderListFilter
  query?: string
  page?: number
  perPage?: number
  sort?: string
  /* Panel filters, as comma lists with the Next admin's names (`?payment=paid,unpaid`). */
  payment?: string
  fulfilment?: string
  method?: string
  date?: string
}

const listParam = (v: unknown): string | undefined =>
  typeof v === 'string' && /^[a-z0-9_,]+$/.test(v) && v.length < 200 ? v : undefined

const ordersRoute = createRoute({
  getParentRoute: () => shellRoute,
  path: '/orders',
  validateSearch: (s: Record<string, unknown>): OrdersSearch => {
    const out: OrdersSearch = {}
    if (typeof s.status === 'string' && (ORDER_LIST_FILTERS as readonly string[]).includes(s.status))
      out.status = s.status as OrderListFilter
    if (typeof s.query === 'string' && s.query) out.query = s.query
    const page = Number(s.page)
    if (Number.isInteger(page) && page > 1) out.page = page
    if (s.perPage !== undefined) out.perPage = parseRowsPerPage(String(s.perPage))
    if (typeof s.sort === 'string' && /^[a-z]+\.(asc|desc)$/.test(s.sort)) out.sort = s.sort
    for (const key of ['payment', 'fulfilment', 'method', 'date'] as const) {
      const v = listParam(s[key])
      if (v) out[key] = v
    }
    return out
  },
  component: lazyRouteComponent(() => import('~/orders/orders-page')),
})

const orderRoute = createRoute({
  getParentRoute: () => shellRoute,
  path: '/orders/$id',
  component: lazyRouteComponent(() => import('~/orders/order-page')),
})

const notFoundRoute = createRoute({
  getParentRoute: () => shellRoute,
  path: '$',
  component: lazyRouteComponent(() => import('~/pages/not-ported')),
})

const routeTree = rootRoute.addChildren([
  loginRoute,
  shellRoute.addChildren([homeRoute, ordersRoute, orderRoute, notFoundRoute]),
])

export const router = createRouter({ routeTree, defaultPreload: 'intent', scrollRestoration: true })

declare module '@tanstack/solid-router' {
  interface Register {
    router: typeof router
  }
}

export { ordersRoute, orderRoute, loginRoute }
