import { queryOptions } from '@tanstack/solid-query'
import { api } from './api'
import { auth } from './auth'

/**
 * What the frame reads on every page, as query options so the router's guard and the
 * components share one cached read: the session, the member's stores, `store.shell` (apps,
 * logo, counts, usage in one call and one transaction), the member's role and the store's
 * public address. Same calls the Next admin's layout makes, from the browser.
 */
export const sessionQuery = () =>
  queryOptions({ queryKey: ['session'], queryFn: () => auth.session(), staleTime: 5 * 60_000 })

export const storesQuery = () =>
  queryOptions({ queryKey: ['stores'], queryFn: () => auth.stores(), staleTime: 5 * 60_000 })

export const shellQuery = () =>
  queryOptions({ queryKey: ['shell'], queryFn: () => api.store.shell(), staleTime: 60_000 })

export const memberQuery = () =>
  queryOptions({ queryKey: ['member'], queryFn: () => api.staff.me(), staleTime: 5 * 60_000 })

export const originQuery = () =>
  queryOptions({
    queryKey: ['store-origin'],
    queryFn: () =>
      api.store.origin().catch(() => import.meta.env.VITE_STOREFRONT_URL ?? 'http://localhost:3100'),
    staleTime: 10 * 60_000,
  })
