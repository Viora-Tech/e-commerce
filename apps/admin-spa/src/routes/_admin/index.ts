import { homeQuery } from '@spa/lib/home-queries'
import HomePage from '@spa/pages/entry/home-page'
import { storeGuard } from '@spa/shell/store-guard'
import { createFileRoute } from '@tanstack/react-router'
import Pending from '@/app/(admin)/loading'
import Missing from '@/app/(admin)/not-found'

export const Route = createFileRoute('/_admin/')({
  loader: ({ context }) => storeGuard(() => context.queryClient.ensureQueryData(homeQuery())),
  pendingComponent: Pending,
  notFoundComponent: Missing,
  component: HomePage,
})
