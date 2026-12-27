import RootProviders from '@spa/shell/root-providers'
import type { QueryClient } from '@tanstack/react-query'
import { createRootRouteWithContext } from '@tanstack/react-router'

export const Route = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  // The tab title when a page sets none (the Next root layout's "Admin").
  head: () => ({ meta: [{ title: 'Admin' }] }),
  component: RootProviders,
})
