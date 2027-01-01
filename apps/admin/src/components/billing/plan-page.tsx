'use client'

import type { PlanView } from '@commerce/core'
import type { BillingInterval, PlanId } from '@commerce/core/billing'
import { CircleAlert, CreditCard, InfoIcon } from '@commerce/ui/icons'
import { Alert, AlertDescription, AlertTitle } from '@commerce/ui/shadcn/alert'
import { Button } from '@commerce/ui/shadcn/button'
import { useState } from 'react'
import { toast } from 'sonner'
import PageHeader from '@/components/layout/page-header'
import { billingContent } from '@/data/billing'
import { useCopy, useFormat } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'
import { daysUntil } from '@/lib/billing'
import { useRouter } from '@/lib/navigation'
import AppsCard, { type BoughtApp } from './apps-card'
import ComparePlansDialog from './compare-plans-dialog'
import CurrentPlanCard from './current-plan-card'
import PlanMoveDialog, { type PlanTarget } from './plan-move-dialog'
import UnlimitedPlanCard from './unlimited-plan-card'

type PlanPageProps = {
  view: PlanView
  apps: BoughtApp[]
}

/**
 * Settings › Plan (Figma 931:9997, owner 1 Dec 2026: keep our "Your plan" and "Apps" as they
 * are): the plan with its usage and nudge, then the apps that cost extra. Bills, the next bill
 * and AutoPay moved to Settings › Billing, laid out as Shopify's. The header is Shopify's: the
 * title alone. One plan action at a time (owner 2 Dec 2026): the trial banner's "Pick a plan"
 * (popup) while trialing, otherwise "Change plan" on the plan card. Banners are Shopify's: tone
 * colour, icon, bold title, one line, the button under the text.
 */
export default function PlanPage({ view, apps }: PlanPageProps) {
  // Hooks
  const copy = useCopy(billingContent)
  const format = useFormat()
  const router = useRouter()
  const [comparing, setComparing] = useState(false)
  const [target, setTarget] = useState<PlanTarget | null>(null)

  // Event handlers
  const handleChoose = (plan: PlanId, interval: BillingInterval) => {
    setComparing(false)
    setTarget({ plan, interval })
  }
  const handleCloseMove = () => setTarget(null)

  const handleKeepPlan = async () => {
    await api.billing.keepPlan()
    toast.success(copy.current.kept)
    router.refresh()
  }

  // Early returns
  // A Koomerce store: nothing to choose, pay or downgrade; its apps still show.
  if (view.unlimited)
    return (
      <div className="flex w-full flex-col gap-4">
        <PageHeader title={copy.title} />
        <UnlimitedPlanCard view={view} />
        <AppsCard apps={apps} />
      </div>
    )

  // Render logic
  const trialDays = daysUntil(view.trialEndsAt)
  const banner =
    view.status === 'paused'
      ? { tone: 'danger' as const, title: copy.banners.pausedTitle, body: copy.banners.pausedBody }
      : view.due
        ? {
            tone: 'warning' as const,
            title: copy.banners.dueTitle(format.money(view.due.amountPaise)),
            body: copy.banners.dueBody(format.date(view.due.periodStart)),
          }
        : view.status === 'trialing'
          ? trialDays > 0
            ? {
                tone: 'info' as const,
                title: copy.banners.trialTitle(trialDays),
                body: copy.banners.trialBody,
              }
            : {
                tone: 'warning' as const,
                title: copy.banners.trialOverTitle,
                body: copy.banners.trialOverBody,
              }
          : null
  const BannerIcon = banner?.tone === 'info' ? InfoIcon : CircleAlert
  const bought = Object.fromEntries(apps.filter((a) => a.access).map((a) => [a.id, a.name]))

  return (
    <div className="flex w-full flex-col gap-4">
      <PageHeader title={copy.title} />
      {banner ? (
        <Alert tone={banner.tone}>
          <BannerIcon />
          <AlertTitle className="font-semibold">{banner.title}</AlertTitle>
          <AlertDescription className="flex flex-col items-start gap-3">
            <span>{banner.body}</span>
            {view.due?.url ? (
              <Button
                size="sm"
                variant="outline"
                nativeButton={false}
                render={<a href={view.due.url} target="_blank" rel="noopener noreferrer" />}
              >
                <CreditCard aria-hidden="true" />
                {copy.banners.pay}
              </Button>
            ) : (
              <Button size="sm" variant="outline" onClick={() => setComparing(true)}>
                {copy.banners.choose}
              </Button>
            )}
          </AlertDescription>
        </Alert>
      ) : null}
      {view.unpaidFees > 0 ? (
        <Alert>
          <CircleAlert />
          <AlertDescription>
            {copy.banners.unpaidFees(format.money(view.unpaidFees))}
          </AlertDescription>
        </Alert>
      ) : null}
      {view.fairUseNotice ? (
        <Alert>
          <InfoIcon />
          <AlertDescription>{copy.banners.fairUse}</AlertDescription>
        </Alert>
      ) : null}
      <CurrentPlanCard
        view={view}
        onKeepPlan={handleKeepPlan}
        showChangePlan={view.status !== 'trialing'}
      />
      <AppsCard apps={apps} />
      <ComparePlansDialog
        open={comparing}
        onOpenChange={setComparing}
        current={view.plan}
        currentInterval={view.interval}
        paid={view.status === 'active'}
        busy={null}
        founding={view.founding}
        onChoose={handleChoose}
      />
      <PlanMoveDialog view={view} target={target} onClose={handleCloseMove} boughtApps={bought} />
    </div>
  )
}
