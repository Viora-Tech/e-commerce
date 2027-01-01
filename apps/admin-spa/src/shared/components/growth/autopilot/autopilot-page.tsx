'use client'

import type { AutopilotView } from '@commerce/api'
import { TrendingUp, TriangleAlert } from '@commerce/ui/icons'
import { Alert, AlertDescription, AlertTitle } from '@commerce/ui/shadcn/alert'
import { Button } from '@commerce/ui/shadcn/button'
import { useState } from 'react'
import { toast } from 'sonner'
import AnalyticsTopBar from '@/components/analytics/analytics-top-bar'
import PageBody from '@/components/layout/page-body'
import { growthAutopilotContent } from '@/data/growth-home'
import { useCopy } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'
import { routes } from '@/lib/routes'
import AutopilotActivity from './autopilot-activity'
import AutopilotConfig from './autopilot-config'
import AutopilotConnect from './autopilot-connect'
import AutopilotHeadline from './autopilot-headline'

type AutopilotPageProps = { initial: AutopilotView }

/**
 * Growth > Autopilot, laid out as Shopify's Campaign Autopilot: the slim bar ("‹" to Growth and
 * the title, nothing on the right), a banner across the top while Autopilot is off, then one
 * centred column with the big status line and the Activity timeline beside Configuration and
 * Connect to a channel. Like Shopify's, the page has no card boxes, only a soft glow behind it.
 */
export default function AutopilotPage({ initial }: AutopilotPageProps) {
  // Hooks
  const copy = useCopy(growthAutopilotContent)
  const [view, setView] = useState(initial)
  const [turningOn, setTurningOn] = useState(false)

  // Event handlers
  const handleTurnOn = async () => {
    setTurningOn(true)
    try {
      setView(await api.marketing.autopilot.saveSettings({ ...view.settings, enabled: true }))
      toast.success(copy.status.turnedOn)
    } catch (err) {
      toast.error(errorText(err, copy.failed))
    } finally {
      setTurningOn(false)
    }
  }

  // Render logic
  const enabled = view.settings.enabled

  return (
    <PageBody>
      <AnalyticsTopBar
        section={{ label: copy.title, href: routes.growth.autopilot(), icon: TrendingUp }}
        back={routes.growth.home()}
      />
      <div className="relative mx-auto flex w-full max-w-[60rem] flex-col gap-8 pt-2">
        <div
          aria-hidden
          className="-z-10 pointer-events-none absolute inset-x-[10%] top-40 h-[28rem] rounded-full bg-radial from-chart-1/8 to-transparent to-70%"
        />
        {enabled ? null : (
          <Alert
            tone="warning"
            action={
              <Button size="sm" loading={turningOn} onClick={() => void handleTurnOn()}>
                {copy.offBanner.action}
              </Button>
            }
          >
            <TriangleAlert aria-hidden="true" />
            <AlertTitle>{copy.offBanner.title}</AlertTitle>
            <AlertDescription>{copy.offBanner.body}</AlertDescription>
          </Alert>
        )}
        <div className="grid grid-cols-1 items-start gap-8 lg:grid-cols-[minmax(0,1fr)_17.5rem]">
          <div className="flex min-w-0 flex-col gap-8">
            <AutopilotHeadline text={enabled ? copy.headline.on : copy.headline.off} />
            <AutopilotActivity view={view} onChange={setView} />
          </div>
          <div className="flex min-w-0 flex-col gap-8">
            <AutopilotConfig settings={view.settings} onSaved={setView} />
            <AutopilotConnect />
          </div>
        </div>
      </div>
    </PageBody>
  )
}
