import { createFileRoute, redirect } from '@tanstack/react-router'
import { routes } from '@/lib/routes'

/** The old warranty length list now lives in the "What customers can ask for" card on Returns. */
export const Route = createFileRoute('/_admin/settings/returns/warranty/')({
  beforeLoad: () => {
    throw redirect({ href: routes.settings.returns() })
  },
})
