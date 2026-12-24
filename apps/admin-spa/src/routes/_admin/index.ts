import { createFileRoute, redirect } from '@tanstack/react-router'
import { routes } from '@/lib/routes'

/** Home is not in the SPA yet: Orders is the first area moved, so it opens first. */
export const Route = createFileRoute('/_admin/')({
  beforeLoad: () => {
    throw redirect({ href: routes.orders.list() })
  },
})
