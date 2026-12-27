import { inSettings } from '@spa/shell/in-settings'
import { createFileRoute } from '@tanstack/react-router'
import Pending from '@/app/(admin)/settings/loading'
import MonthlyExpensesSettings from '@/components/settings/expenses/monthly-expenses-settings'

export const Route = createFileRoute('/_admin/settings/expenses/')({
  head: () => ({ meta: [{ title: 'Monthly expenses' }] }),
  pendingComponent: inSettings(Pending),
  component: inSettings(MonthlyExpensesSettings),
})
