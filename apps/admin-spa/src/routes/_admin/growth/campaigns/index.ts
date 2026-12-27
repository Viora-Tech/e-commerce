import { campaignsQuery } from '@spa/lib/growth-queries'
import CampaignsRoutePage from '@spa/pages/growth-area/campaigns-route-page'
import { storeGuard } from '@spa/shell/store-guard'
import { createFileRoute } from '@tanstack/react-router'
import Pending from '@/app/(admin)/growth/campaigns/loading'

export const Route = createFileRoute('/_admin/growth/campaigns/')({
  validateSearch: (s: Record<string, unknown>) => ({
    tab: s.tab === 'links' ? ('links' as const) : undefined,
  }),
  loaderDeps: ({ search }) => ({ tab: search.tab }),
  loader: async ({ context, deps }) => {
    // Tracking links read their own rows; Campaigns reads its list first.
    if (deps.tab !== 'links')
      await storeGuard(() => context.queryClient.ensureQueryData(campaignsQuery()))
  },
  head: () => ({ meta: [{ title: 'Campaigns' }] }),
  pendingComponent: Pending,
  component: CampaignsRoutePage,
})
