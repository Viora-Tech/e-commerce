import SelectStorePage from '@spa/pages/entry/select-store-page'
import { createFileRoute } from '@tanstack/react-router'
import Pending from '@/app/(admin)/loading'
import Missing from '@/app/(admin)/not-found'

export const Route = createFileRoute('/_admin/select-store/')({
  pendingComponent: Pending,
  notFoundComponent: Missing,
  component: SelectStorePage,
})
