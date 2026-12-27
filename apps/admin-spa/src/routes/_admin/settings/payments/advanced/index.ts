import { inSettings } from '@spa/shell/in-settings'
import { createFileRoute } from '@tanstack/react-router'
import Pending from '@/app/(admin)/settings/loading'
import AdvancedPayments from '@/app/(admin)/settings/payments/advanced/advanced-payments'

export const Route = createFileRoute('/_admin/settings/payments/advanced/')({
  head: () => ({ meta: [{ title: 'Advanced payments' }] }),
  pendingComponent: inSettings(Pending),
  component: inSettings(AdvancedPayments),
})
