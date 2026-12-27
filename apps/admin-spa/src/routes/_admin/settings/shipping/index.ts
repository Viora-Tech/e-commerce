import { inSettings } from '@spa/shell/in-settings'
import { createFileRoute, redirect } from '@tanstack/react-router'
import Pending from '@/app/(admin)/settings/shipping/loading'
import ShippingPage from '@/components/shipping-settings/shipping-page'
import { routes } from '@/lib/routes'

export const Route = createFileRoute('/_admin/settings/shipping/')({
  // Packages opened in place here until 21 Dec 2026; saved links go to their own page.
  beforeLoad: ({ location }) => {
    if ((location.search as { open?: unknown }).open === 'boxes')
      throw redirect({ href: routes.settings.packages() })
  },
  head: () => ({ meta: [{ title: 'Shipping & delivery' }] }),
  pendingComponent: inSettings(Pending),
  component: inSettings(ShippingPage),
})
