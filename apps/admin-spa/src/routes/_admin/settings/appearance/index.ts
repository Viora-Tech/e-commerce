import { createFileRoute, redirect } from '@tanstack/react-router'
import { routes } from '@/lib/routes'

/**
 * Appearance left Settings (owner, 1 Dec 2026): light or dark sits in the top bar and your accent
 * under Account › Appearance. Old links land on the Settings home.
 */
export const Route = createFileRoute('/_admin/settings/appearance/')({
  beforeLoad: () => {
    throw redirect({ href: routes.settings.home() })
  },
})
