import { preferencesQuery } from '@spa/lib/online-store-queries'
import PreferencesRoutePage from '@spa/pages/online-store-area/preferences-route-page'
import { storeGuard } from '@spa/shell/store-guard'
import { createFileRoute } from '@tanstack/react-router'
import Pending from '@/app/(admin)/online-store/preferences/loading'

export const Route = createFileRoute('/_admin/online-store/preferences/')({
  loader: ({ context }) =>
    storeGuard(() => context.queryClient.ensureQueryData(preferencesQuery())),
  head: () => ({ meta: [{ title: 'Preferences' }] }),
  pendingComponent: Pending,
  component: PreferencesRoutePage,
})
