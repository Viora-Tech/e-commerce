import { inSettings } from '@spa/shell/in-settings'
import { createFileRoute } from '@tanstack/react-router'
import Pending from '@/app/(admin)/settings/loading'
import PaymentsPage from '@/components/payments/payments-page'

export const Route = createFileRoute('/_admin/settings/payments/')({
  head: () => ({ meta: [{ title: 'Payments' }] }),
  pendingComponent: inSettings(Pending),
  component: inSettings(PaymentsPage),
})
