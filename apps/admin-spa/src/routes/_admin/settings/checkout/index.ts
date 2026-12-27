import { inSettings } from '@spa/shell/in-settings'
import { createFileRoute } from '@tanstack/react-router'
import Pending from '@/app/(admin)/settings/checkout/loading'
import CheckoutSettings from '@/components/settings/checkout-settings'

export const Route = createFileRoute('/_admin/settings/checkout/')({
  head: () => ({ meta: [{ title: 'Checkout' }] }),
  pendingComponent: inSettings(Pending),
  component: inSettings(CheckoutSettings),
})
