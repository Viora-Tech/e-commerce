import { themesLibraryQuery } from '@spa/lib/online-store-queries'
import ThemesLibraryPage from '@spa/pages/online-store-area/themes-library-page'
import { storeGuard } from '@spa/shell/store-guard'
import { createFileRoute } from '@tanstack/react-router'
import Pending from '@/app/(admin)/online-store/themes/loading'

export const Route = createFileRoute('/_admin/online-store/themes/')({
  loader: ({ context }) =>
    storeGuard(() => context.queryClient.ensureQueryData(themesLibraryQuery())),
  head: () => ({ meta: [{ title: 'Themes' }] }),
  pendingComponent: Pending,
  component: ThemesLibraryPage,
})
