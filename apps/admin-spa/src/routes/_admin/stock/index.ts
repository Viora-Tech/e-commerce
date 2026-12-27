import { createFileRoute, redirect } from '@tanstack/react-router'
import { routes } from '@/lib/routes'

/** Stock has no page of its own; it opens on Inventory. */
export const Route = createFileRoute('/_admin/stock/')({
  beforeLoad: () => {
    throw redirect({ href: routes.stock.inventory() })
  },
})
