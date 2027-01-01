'use client'

import { META_CHANNELS, type MetaChannel } from '@commerce/core/sales-channels'
import PillTabs from '@/components/layout/pill-tabs'
import { metaAdsContent } from '@/data/meta-ads'
import { salesChannelsContent } from '@/data/sales-channels'
import { useCopy } from '@/hooks/use-copy'
import { useRouter } from '@/lib/navigation'
import { routes } from '@/lib/routes'

type Tab = MetaChannel | 'ads'

/** The Meta page's tabs (Facebook, Instagram, WhatsApp) with Ads results picked. */
export default function MetaTabs() {
  // Hooks
  const router = useRouter()
  const shared = useCopy(salesChannelsContent)
  const copy = useCopy(metaAdsContent)

  // Event handlers
  const handleChange = (tab: Tab) => {
    if (tab !== 'ads') router.push(routes.salesChannels.socialChannel(tab))
  }

  // Render logic
  return (
    <nav aria-label={shared.socialPage.meta.tabsLabel} className="border-b border-border">
      <PillTabs<Tab>
        tabs={[
          ...META_CHANNELS.map((c) => ({ value: c as Tab, label: shared.social[c].name })),
          { value: 'ads', label: copy.tab },
        ]}
        value="ads"
        onChange={handleChange}
      />
    </nav>
  )
}
