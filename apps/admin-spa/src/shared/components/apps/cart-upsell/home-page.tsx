'use client'

import { ShoppingCart } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import { useState } from 'react'
import { toast } from 'sonner'
import LoadFailedState from '@/components/apps/shared/load-failed-state'
import DataCard from '@/components/layout/data-card'
import DateRangePicker from '@/components/layout/date-range-picker'
import IconBadge from '@/components/layout/icon-badge'
import Link from '@/components/layout/link'
import PageHeader from '@/components/layout/page-header'
import SectionHead from '@/components/layout/section-head'
import SectionPageSkeleton from '@/components/layout/section-page-skeleton'
import StatusChip from '@/components/layout/status-chip'
import { TILE } from '@/components/status/tile-tone'
import { cartUpsellContent } from '@/data/cart-upsell'
import { useCopy } from '@/hooks/use-copy'
import { useLoad } from '@/hooks/use-load'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'
import { type HomeRange, rangeFor } from '@/lib/home-range'
import AbTestCard from './ab-test-card'
import HomeDiscountsCard from './home-discounts-card'
import HomeEarnings from './home-earnings'
import HomeHelpRow from './home-help-row'
import HomeSetupGuide from './home-setup-guide'
import { stepsDone } from './home-steps'
import PreviewLinkCard from './preview-link-card'

const HOME = '/apps/cart-upsell'
const EDITOR = `${HOME}/editor`
const PRESETS = ['7d', '30d', 'thisMonth', 'lastMonth', 'thisQuarter', 'custom'] as const

/**
 * The app's home in Upcart's layout: the title with Live on your store or Not live, the period
 * and Open editor; Earnings (three figures with trend lines); a dashed "not live yet" card
 * until it is published; the Setup guide; the preview link and A/B test as compact rows; the
 * discounts the app manages; and Help. First run (no draft yet) shows Start setup instead.
 */
export default function CartUpsellHomePage() {
  // Hooks
  const { home: copy } = useCopy(cartUpsellContent)
  const state = useLoad(() => api.cartUpsell.state())
  const [busy, setBusy] = useState(false)
  const [range, setRange] = useState<HomeRange>(() => rangeFor('30d'))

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
  const { draft, live, versionB } = state.data
  if (!draft) {
    return (
      <div className="mx-auto flex w-full max-w-[60rem] flex-col gap-5">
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
  const badge = isLive ? (changed ? 'changes' : 'live') : 'off'

  return (
    <div className="mx-auto flex w-full max-w-[60rem] flex-col gap-6">
      <PageHeader
        title={copy.title}
        summary={copy.summary}
        badges={
          <StatusChip
            tone={badge === 'live' ? 'success' : badge === 'changes' ? 'attention' : 'neutral'}
          >
            {copy.badge[badge]}
          </StatusChip>
        }
        actions={
          <>
            <DateRangePicker range={range} presets={PRESETS} onApply={(r) => setRange(r)} />
            {isLive ? (
              <Button variant="outline" disabled={busy} onClick={() => handlePublish(false)}>
                {copy.unpublish}
              </Button>
            ) : null}
            {!isLive || changed ? (
              <Button variant="outline" disabled={busy} onClick={() => handlePublish(true)}>
                {copy.publish}
              </Button>
            ) : null}
            <Button nativeButton={false} render={<Link href={EDITOR} />}>
              {copy.openEditor}
            </Button>
          </>
        }
      />
      <HomeEarnings range={range} />
      {isLive ? null : (
        <div className="flex flex-wrap items-center gap-4 rounded-lg border border-line border-dashed bg-muted/40 px-5 py-6">
          <IconBadge icon={ShoppingCart} tone={TILE.carts} />
          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="text-body-strong">{copy.offTitle}</span>
            <span className="text-caption text-muted-foreground">{copy.offBody}</span>
          </div>
          <Button variant="outline" size="sm" nativeButton={false} render={<Link href={EDITOR} />}>
            {copy.openEditor}
          </Button>
        </div>
      )}
      <HomeSetupGuide
        done={stepsDone(draft, isLive)}
        busy={busy}
        onPublish={() => handlePublish(true)}
      />
      <section className="flex flex-col gap-3">
        <SectionHead title={copy.tools} />
        <PreviewLinkCard hasB={versionB !== null} />
        <AbTestCard versionB={versionB} aLive={isLive} onChanged={state.retry} />
      </section>
      <section className="flex flex-col gap-3">
        <SectionHead title={copy.discountsTitle} />
        <HomeDiscountsCard />
      </section>
      <section className="flex flex-col gap-3">
        <SectionHead title={copy.help} />
        <HomeHelpRow copy={copy} />
      </section>
    </div>
  )
}
