'use client'

import { Alert, AlertDescription, AlertTitle } from '@commerce/ui/shadcn/alert'
import { Button } from '@commerce/ui/shadcn/button'
import { RadioGroup } from '@commerce/ui/shadcn/radio-group'
import { useState } from 'react'
import { toast } from 'sonner'
import RadioOption from '@/components/fields/radio-option'
import DataCard from '@/components/layout/data-card'
import { quantityBreaksContent } from '@/data/quantity-breaks'
import { quantityBreaksExtrasContent } from '@/data/quantity-breaks-extras'
import { useCopy, useLocale } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'
import type { DealForm, LoadedDeal } from './deal-form'
import { type VersionBForm, versionBInput, versionBOf, versionBReady } from './extras-form'
import VersionBCard from './version-b-card'

type TestTabProps = {
  /** Null for a new deal: a test needs a saved one. */
  deal: LoadedDeal | null
  form: DealForm
  /** The test started or ended: reload the deal. */
  onChanged: () => void
  onSeeResults: () => void
}

/**
 * The A/B test tab (Figma 1429:2036). 50/50 by shopper, the same version for 30 days, and B may
 * be no deal (owner, 23 Dec 2026): those are facts on the page, not settings. The merchant picks
 * the winner on Results; nothing switches on its own.
 */
export default function TestTab({ deal, form, onChanged, onSeeResults }: TestTabProps) {
  // Hooks
  const { test: copy } = useCopy(quantityBreaksExtrasContent)
  const { tiers: tierCopy } = useCopy(quantityBreaksContent)
  const locale = useLocale()
  const [b, setB] = useState<VersionBForm>(() =>
    versionBOf(form.tiers, form.gift.enabled, form.addon.enabled),
  )
  const [busy, setBusy] = useState(false)

  // Event handlers
  const handleStart = async () => {
    if (!deal) return
    setBusy(true)
    try {
      await api.quantityBreaks.startTest({ id: deal.id, test: versionBInput(b) })
      toast.success(copy.started)
      onChanged()
    } catch (err) {
      toast.error(errorText(err, copy.failed))
    } finally {
      setBusy(false)
    }
  }

  const date = (iso: string | null) =>
    iso ? new Date(iso).toLocaleDateString(locale, { day: 'numeric', month: 'short' }) : ''
  // Early returns
  const test = deal?.abTest ?? null
  if (test?.status === 'running') {
    return (
      <DataCard title={copy.runningTitle} subtitle={copy.runningSince(date(test.startedAt))}>
        <Button variant="outline" onClick={onSeeResults} className="self-start">
          {copy.seeResults}
        </Button>
      </DataCard>
    )
  }

  // Render logic
  const aWords = new Map(
    form.tiers.map((t) => {
      const label = tierCopy.methods[t.method]
      const words =
        t.method === 'percent'
          ? label.replace('%', `${t.value}%`)
          : t.method === 'fixed'
            ? label.replace('₹', `₹${t.value}`)
            : t.method === 'price'
              ? `${label} ₹${t.value}`
              : label
      return [Number(t.quantity), words] as const
    }),
  )
  return (
    <>
      <DataCard title={copy.title} subtitle={copy.subtitle}>
        {test?.status === 'ended' && test.kept ? (
          <Alert>
            <AlertTitle>{copy.endedTitle}</AlertTitle>
            <AlertDescription>
              {copy.endedKept(test.kept.toUpperCase(), date(test.endedAt))}
            </AlertDescription>
          </Alert>
        ) : null}
        {deal ? null : (
          <Alert>
            <AlertDescription>{copy.saveFirst}</AlertDescription>
          </Alert>
        )}
      </DataCard>
      <VersionBCard
        b={b}
        aWords={aWords}
        hasGift={form.gift.enabled}
        hasAddon={form.addon.enabled}
        onChange={setB}
      />
      <DataCard title={copy.whoTitle}>
        <dl className="grid gap-4 sm:grid-cols-2">
          <div className="flex flex-col gap-1">
            <dt className="text-caption text-muted-foreground">{copy.split}</dt>
            <dd className="text-body font-medium">{copy.splitValue}</dd>
            <dd className="text-caption text-muted-foreground">{copy.splitHelp}</dd>
          </div>
          <div className="flex flex-col gap-1">
            <dt className="text-caption text-muted-foreground">{copy.same}</dt>
            <dd className="text-body font-medium">{copy.sameValue}</dd>
            <dd className="text-caption text-muted-foreground">{copy.sameHelp}</dd>
          </div>
        </dl>
      </DataCard>
      <DataCard
        title={copy.winnerTitle}
        subtitle={copy.youChoose}
        bodyClassName="flex flex-col gap-4"
      >
        <RadioGroup
          aria-label={copy.winnerTitle}
          value={b.metric}
          onValueChange={(v) => setB({ ...b, metric: v === 'orders' ? 'orders' : 'revenue' })}
          className="flex flex-col gap-2"
        >
          <RadioOption id="qb-metric-revenue" value="revenue" label={copy.revenue} />
          <RadioOption id="qb-metric-orders" value="orders" label={copy.orders} />
        </RadioGroup>
        <Button
          onClick={handleStart}
          disabled={!deal || busy || !versionBReady(b)}
          className="self-start whitespace-nowrap"
        >
          {busy ? copy.starting : test ? copy.startAnother : copy.start}
        </Button>
      </DataCard>
    </>
  )
}
