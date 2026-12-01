'use client'

import type { PlanView } from '@commerce/core'
import type { BillingInterval, PlanId } from '@commerce/core/billing'
import { CircleAlert, CreditCard, InfoIcon } from '@commerce/ui/icons'
import { Alert, AlertDescription } from '@commerce/ui/shadcn/alert'
import { Button } from '@commerce/ui/shadcn/button'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useState } from 'react'
import { toast } from 'sonner'
import PageHeader from '@/components/layout/page-header'
import { billingContent } from '@/data/billing'
import { useCopy, useFormat } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'
import { daysUntil } from '@/lib/billing'
import { routes } from '@/lib/routes'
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
 * and AutoPay moved to Settings › Billing, laid out as Shopify's. Plans are picked on Change
 * plan; the trial banner's "Pick a plan" opens them in a popup.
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
        <PageHeader title={copy.title} subtitle={copy.subtitle} />
        <UnlimitedPlanCard view={view} />
        <AppsCard apps={apps} />
      </div>
    )

  // Render logic
  const trialDays = daysUntil(view.trialEndsAt)
  const banner =
    view.status === 'paused'
      ? { tone: 'danger' as const, text: copy.banners.paused }
      : view.due
        ? {
            tone: 'attention' as const,
            text: copy.banners.due(
              format.money(view.due.amountPaise),
              format.date(view.due.periodStart),
            ),
          }
        : view.status === 'trialing'
          ? {
              tone: 'info' as const,
              text: trialDays > 0 ? copy.banners.trial(trialDays) : copy.banners.trialOver,
            }
          : null
  const bought = Object.fromEntries(apps.filter((a) => a.access).map((a) => [a.id, a.name]))

  return (
    <div className="flex w-full flex-col gap-4">
      <PageHeader
        title={copy.title}
        subtitle={copy.subtitle}
        actions={
          <>
            <Button
              variant="outline"
              nativeButton={false}
              render={<Link href={`${routes.settings.billingPlans()}#compare`} />}
            >
              {copy.viewAllPlans}
            </Button>
            <Button nativeButton={false} render={<Link href={routes.settings.billingPlans()} />}>
              {copy.changePlan.action}
            </Button>
          </>
        }
      />
      {banner ? (
        <Alert variant={banner.tone === 'danger' ? 'destructive' : 'default'}>
          {banner.tone === 'info' ? <InfoIcon /> : <CircleAlert />}
          <AlertDescription className="flex flex-wrap items-center justify-between gap-3">
            <span>{banner.text}</span>
            {view.due?.url ? (
              <Button
                size="sm"
                nativeButton={false}
                render={<a href={view.due.url} target="_blank" rel="noopener noreferrer" />}
              >
                <CreditCard aria-hidden="true" />
                {copy.banners.pay}
              </Button>
            ) : (
              <Button size="sm" onClick={() => setComparing(true)}>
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
      <CurrentPlanCard view={view} onKeepPlan={handleKeepPlan} />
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
