import { isPolicyType, POLICY_TITLES } from '@commerce/core/policies'
import PolicyRoutePage from '@spa/pages/settings-area/policy-route-page'
import { inSettings } from '@spa/shell/in-settings'
import { createFileRoute, notFound } from '@tanstack/react-router'
import Missing from '@/app/(admin)/not-found'
import Pending from '@/app/(admin)/settings/policies/[type]/loading'

export const Route = createFileRoute('/_admin/settings/policies/$type/')({
  beforeLoad: ({ params }) => {
    if (!isPolicyType(params.type)) throw notFound()
  },
  head: ({ params }) => ({
    meta: [{ title: isPolicyType(params.type) ? POLICY_TITLES[params.type] : 'Policies' }],
  }),
  pendingComponent: inSettings(Pending),
  notFoundComponent: inSettings(Missing),
  component: inSettings(PolicyRoutePage),
})
