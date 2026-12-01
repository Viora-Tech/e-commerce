'use client'

import type { AutopilotView, MarketingKpi } from '@commerce/api'
import { TrendingUp } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import { Label } from '@commerce/ui/shadcn/label'
import { Switch } from '@commerce/ui/shadcn/switch'
import { useState } from 'react'
import { toast } from 'sonner'
import AnalyticsTopBar from '@/components/analytics/analytics-top-bar'
import PageBody from '@/components/layout/page-body'
import MarketsSection from '@/components/markets/markets-section'
import { AUTOPILOT_DOCS_URL, growthAutopilotContent } from '@/data/growth-home'
import { useCopy } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'
import { routes } from '@/lib/routes'
import AttributedSalesCard from '../overview/attributed-sales-card'
import AdChannelsCard from './ad-channels-card'
import AutopilotHeadline from './autopilot-headline'
import AutopilotProposalsCard from './autopilot-proposals-card'
import AutopilotSettingsCard from './autopilot-settings-card'

type AutopilotPageProps = {
  initial: AutopilotView
  /** Sales attributed to marketing over the last 30 days, against the 30 before. */
  results: {
    attributed: MarketingKpi | undefined
    total: MarketingKpi | undefined
    days: string[]
  }
}

/**
 * Growth > Autopilot, laid out as Shopify's Campaign Autopilot: the slim bar (How Autopilot works
 * and the on/off switch on the right), one centred column with the big status line and Activity
 * (Plan campaigns and the proposals to approve or dismiss) beside Configuration (goals and the
 * weekly budget) and Connect to a channel. What marketing brought in sits under Activity.
 */
export default function AutopilotPage({ initial, results }: AutopilotPageProps) {
  // Hooks
  const copy = useCopy(growthAutopilotContent)
  const [view, setView] = useState(initial)
  const [toggling, setToggling] = useState(false)

  // Event handlers
  const handleToggle = async (on: boolean) => {
    setToggling(true)
    try {
      setView(await api.marketing.autopilot.saveSettings({ ...view.settings, enabled: on }))
      toast.success(on ? copy.status.turnedOn : copy.status.turnedOff)
    } catch (err) {
      toast.error(errorText(err, copy.failed))
    } finally {
      setToggling(false)
    }
  }

  // Render logic
  const enabled = view.settings.enabled

  return (
    <PageBody>
      <AnalyticsTopBar
        section={{ label: copy.title, href: routes.growth.autopilot(), icon: TrendingUp }}
        actions={
          <>
            <Button
              variant="ghost"
              size="sm"
              render={<a href={AUTOPILOT_DOCS_URL} target="_blank" rel="noreferrer" />}
              nativeButton={false}
            >
              {copy.learnMore}
            </Button>
            <Label className="flex items-center gap-2 font-normal">
              <Switch
                checked={enabled}
                disabled={toggling}
                onCheckedChange={(on) => void handleToggle(on)}
              />
              {copy.status.toggle}: {enabled ? copy.status.on : copy.status.off}
            </Label>
          </>
        }
      />
      <div className="mx-auto grid w-full max-w-[62rem] grid-cols-1 items-start gap-8 pt-4 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="flex min-w-0 flex-col gap-6">
          <AutopilotHeadline text={enabled ? copy.headline.on : copy.headline.off} />
          <AutopilotProposalsCard view={view} onChange={setView} />
          <AttributedSalesCard
            attributed={results.attributed}
            total={results.total}
            days={results.days}
          />
        </div>
        <div className="flex min-w-0 flex-col gap-6">
          <MarketsSection title={copy.sections.configuration} card={false}>
            <AutopilotSettingsCard settings={view.settings} onSaved={setView} />
          </MarketsSection>
          <MarketsSection title={copy.sections.connect} card={false}>
            <AdChannelsCard />
          </MarketsSection>
        </div>
      </div>
    </PageBody>
  )
}
