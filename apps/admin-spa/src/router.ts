import { createRouter } from '@tanstack/react-router'
import { queryClient } from './lib/query-client'
import { parseSearch, stringifySearch } from './lib/search-params'
import { routeTree } from './routeTree.gen'

/**
 * The SPA's router. Loaders read through the query cache, so the router keeps no copy of its
 * own (`defaultPreloadStaleTime: 0`); hovering a link loads its page code and data early.
 */
export const router = createRouter({
  routeTree,
  context: { queryClient },
  defaultPreloadStaleTime: 0,
  defaultPreload: 'intent',
  // A loading shape shows only when a page takes longer than this (no flash on fast loads).
  defaultPendingMs: 300,
  scrollRestoration: true,
  parseSearch,
  stringifySearch,
})

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router
  }
}
