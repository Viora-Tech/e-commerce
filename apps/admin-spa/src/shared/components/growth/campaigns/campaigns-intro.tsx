'use client'

import { siteConfig } from '@commerce/config/site'
import { Button } from '@commerce/ui/shadcn/button'
import AppStoreLink from '@/components/apps/app-store-link'
import { campaignsContent } from '@/data/marketing-campaigns'
import { useCopy } from '@/hooks/use-copy'
import CampaignsIntroPicture from './campaigns-intro-picture'
import CreateCampaignMenu from './create-campaign-menu'

/** The merchant guide's Campaigns page ("Learn more"). */
const CAMPAIGNS_DOCS_URL = `${siteConfig.urls.docs}/merchant-guide/growth/campaigns`

/**
 * Shopify's empty Campaigns page in one card: the heading, a line, Create campaign and Learn
 * more with the picture on the right, then a grey band to browse marketing apps.
 */
export default function CampaignsIntro() {
  // Hooks
  const copy = useCopy(campaignsContent.intro)

  // Render logic
  return (
    <div className="overflow-hidden rounded-xl border bg-card shadow-xs">
      <div className="mx-auto flex max-w-[52rem] flex-wrap items-center justify-between gap-6 px-6 py-8">
        <div className="flex max-w-md flex-col gap-3">
          <h2 className="text-card-title text-foreground">{copy.heading}</h2>
          <p className="text-body text-muted-foreground">{copy.body}</p>
          <div className="flex flex-wrap items-center gap-2">
            <CreateCampaignMenu />
            <Button
              variant="outline"
              nativeButton={false}
              render={<a href={CAMPAIGNS_DOCS_URL} target="_blank" rel="noreferrer" />}
            >
              {copy.learnMore}
            </Button>
          </div>
        </div>
        <CampaignsIntroPicture label={copy.picture} />
      </div>
      <div className="border-t bg-muted/50">
        <div className="mx-auto flex max-w-[52rem] flex-col items-start gap-2 px-6 py-6">
          <h3 className="text-body-strong text-foreground">{copy.apps.heading}</h3>
          <p className="max-w-md text-body text-muted-foreground">{copy.apps.body}</p>
          <AppStoreLink category="marketing" size="sm" className="mt-1">
            {copy.apps.action}
          </AppStoreLink>
        </div>
      </div>
    </div>
  )
}
