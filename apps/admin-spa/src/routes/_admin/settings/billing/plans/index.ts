import { createFileRoute, redirect } from '@tanstack/react-router'
import { routes } from '@/lib/routes'

/** Change plan moved under Settings › Plan (1 Dec 2026); old links land there. */
export const Route = createFileRoute('/_admin/settings/billing/plans/')({
  beforeLoad: () => {
    throw redirect({ href: routes.settings.billingPlans() })
  },
})
