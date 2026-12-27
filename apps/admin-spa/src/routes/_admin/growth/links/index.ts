import { createFileRoute, redirect } from '@tanstack/react-router'
import { routes } from '@/lib/routes'

/** Tracking links moved to a tab of Campaigns, as in Shopify. */
export const Route = createFileRoute('/_admin/growth/links/')({
  beforeLoad: () => {
    throw redirect({ href: routes.growth.trackingLinks() })
  },
})
