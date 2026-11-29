'use client'

import { type CartDrawerConfig, tierDiscountInput, tierGoalBelow } from '@commerce/core/cart-upsell'
import { describeDiscountValue } from '@commerce/core/discounts'
import { CheckIcon } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import Link from 'next/link'
import { useState } from 'react'
import { toast } from 'sonner'
import LoadFailedState from '@/components/apps/shared/load-failed-state'
import DataCard from '@/components/layout/data-card'
import PageHeader from '@/components/layout/page-header'
import SectionPageSkeleton from '@/components/layout/section-page-skeleton'
import StatusChip from '@/components/layout/status-chip'
import { cartUpsellContent } from '@/data/cart-upsell'
import { useCopy, useFormat } from '@/hooks/use-copy'
import { useLoad } from '@/hooks/use-load'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'
import AbTestCard from './ab-test-card'
import PreviewLinkCard from './preview-link-card'

const HOME = '/apps/cart-upsell'
const STEPS = ['look', 'rewards', 'upsells', 'publish'] as const

/** Which setup steps are done for this drawer. */
function stepsDone(
  draft: CartDrawerConfig,
  live: boolean,
): Record<(typeof STEPS)[number], boolean> {
  const on = (k: string) => draft.sections.some((s) => s.key === k && s.enabled)
  return {
    look: true,
    rewards: on('rewards') && draft.rewards.tiers.length > 0,
    upsells: on('upsells'),
    publish: live,
  }
}

/**
 * The app's home: set up (first run), or the drawer's status with Publish and Unpublish, the
 * setup guide, the discounts Publish turns on, and what happens to the theme's own cart.
 */
export default function CartUpsellHomePage() {
  // Hooks
  const { home: copy } = useCopy(cartUpsellContent)
  const format = useFormat()
  const state = useLoad(() => api.cartUpsell.state())
  const [busy, setBusy] = useState(false)

  // Event handlers
  const handlePublish = async (on: boolean) => {
    setBusy(true)
    try {
      if (on) await api.cartUpsell.publish()
      else await api.cartUpsell.unpublish()
      toast.success(on ? copy.published : copy.unpublished)
      state.retry()
    } catch (err) {
      toast.error(errorText(err, copy.failed))
    } finally {
      setBusy(false)
    }
  }

  // Early returns
  if (state.failed) {
    return (
      <div className="flex flex-col gap-4">
        <PageHeader title={copy.title} summary={copy.summary} />
        <LoadFailedState
          size="page"
          heading={copy.loadFailed}
          failed={state.failed}
          onRetry={state.retry}
        />
      </div>
    )
  }
  if (!state.data)
    return <SectionPageSkeleton cards={3} title={copy.title} subtitle={copy.summary} />
  const { draft, live, publishedAt, versionB } = state.data
  if (!draft) {
    return (
      <div className="mx-auto flex w-full max-w-[50rem] flex-col gap-5">
        <PageHeader title={copy.title} summary={copy.summary} />
        <DataCard title={copy.startTitle}>
          <div className="flex flex-col items-start gap-4">
            <p className="text-body text-muted-foreground">{copy.startBody}</p>
            <Button nativeButton={false} render={<Link href={`${HOME}/setup`} />}>
              {copy.start}
            </Button>
          </div>
        </DataCard>
      </div>
    )
  }

  // Render logic
  const isLive = live !== null
  const changed = isLive && JSON.stringify(live) !== JSON.stringify(draft)
  const status = isLive ? (changed ? 'changes' : 'live') : 'draft'
  const done = stepsDone(draft, isLive)
  const doneCount = STEPS.filter((s) => done[s]).length
  const tiers = draft.sections.some((s) => s.key === 'rewards' && s.enabled)
    ? draft.rewards.tiers
    : []

  return (
    <div className="mx-auto flex w-full max-w-[50rem] flex-col gap-5">
      <PageHeader
        title={copy.title}
        summary={copy.summary}
        badges={
          <StatusChip
            tone={status === 'live' ? 'success' : status === 'changes' ? 'attention' : 'neutral'}
          >
            {copy.status[status]}
          </StatusChip>
        }
        actions={
          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              nativeButton={false}
              render={<Link href={`${HOME}/editor`} />}
            >
              {copy.openEditor}
            </Button>
            {isLive ? (
              <Button variant="outline" disabled={busy} onClick={() => handlePublish(false)}>
                {copy.unpublish}
              </Button>
            ) : null}
            <Button disabled={busy || (isLive && !changed)} onClick={() => handlePublish(true)}>
              {copy.publish}
            </Button>
          </div>
        }
      />
      <p className="text-body text-muted-foreground">
        {publishedAt && isLive
          ? copy.liveSince(format.dateTime(new Date(publishedAt)))
          : copy.notLive}
      </p>
      <DataCard
        title={copy.guide}
        action={
          <span className="text-caption text-muted-foreground">
            {copy.guideCount(doneCount, STEPS.length)}
          </span>
        }
      >
        <ol className="flex flex-col divide-y divide-line">
          {STEPS.map((s) => (
            <li key={s} className="flex items-start gap-3 py-3 first:pt-0 last:pb-0">
              <span
                className={`mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full border ${
                  done[s]
                    ? 'border-success bg-success text-background'
                    : 'border-dashed border-muted-foreground'
                }`}
              >
                {done[s] ? <CheckIcon className="size-3" /> : null}
              </span>
              <span className="flex flex-col gap-0.5">
                <span className="text-body-strong">{copy.steps[s].title}</span>
                <span className="text-caption text-muted-foreground">{copy.steps[s].body}</span>
              </span>
            </li>
          ))}
        </ol>
      </DataCard>
      <PreviewLinkCard hasB={versionB !== null} />
      <AbTestCard versionB={versionB} aLive={isLive} onChanged={state.retry} />
      <DataCard title={copy.goesLive}>
        {tiers.length === 0 ? (
          <p className="text-body text-muted-foreground">{copy.noDiscounts}</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {tiers.map((t) => {
              const input = tierDiscountInput(
                t,
                draft.rewards.goal,
                tierGoalBelow(draft.rewards, t),
              )
              return (
                <li key={t.id} className="flex items-baseline justify-between gap-3 text-body">
                  <span>{t.label}</span>
                  <span className="text-muted-foreground">
                    {describeDiscountValue(input)} ·{' '}
                    {draft.rewards.goal === 'amount' ? format.money(t.goal) : t.goal}
                  </span>
                </li>
              )
            })}
          </ul>
        )}
      </DataCard>
      <DataCard title={copy.themeTitle}>
        <p className="text-body text-muted-foreground">{copy.themeBody}</p>
      </DataCard>
    </div>
  )
}
