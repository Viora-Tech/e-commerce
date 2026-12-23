'use client'

import { Badge } from '@commerce/ui/shadcn/badge'
import { Button } from '@commerce/ui/shadcn/button'
import { useState } from 'react'
import { toast } from 'sonner'
import LoadFailedState from '@/components/apps/shared/load-failed-state'
import ConfirmDialog from '@/components/layout/confirm-dialog'
import DataCard from '@/components/layout/data-card'
import DataCardSkeleton from '@/components/layout/data-card-skeleton'
import { quantityBreaksExtrasContent } from '@/data/quantity-breaks-extras'
import { useCopy } from '@/hooks/use-copy'
import { useLoad } from '@/hooks/use-load'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'
import { formatPaise } from '@/lib/money'
import ResultsChartCard from './results-chart-card'
import ResultsTiersCard from './results-tiers-card'

type ResultsTabProps = {
  dealId: string
  /** The test ended: reload the deal. */
  onChanged: () => void
}

type Arm = 'a' | 'b'

const pct = (n: number) => `${n >= 0 ? '+' : '−'}${Math.abs(Math.round(n * 1000) / 10)}%`
const share = (part: number, of: number) =>
  of > 0 ? `${Math.round((part / of) * 1000) / 10}%` : '—'

/**
 * The A/B results (Figma 1429:11163): who leads on revenue per visitor, how sure that is, each
 * version's numbers, and the merchant's two buttons. Welch's test on each visitor's spend
 * (`dealAbVerdict` in core); nothing switches on its own.
 */
export default function ResultsTab({ dealId, onChanged }: ResultsTabProps) {
  // Hooks
  const { results: copy } = useCopy(quantityBreaksExtrasContent)
  const { data, failed, loading, retry } = useLoad(
    () => api.quantityBreaks.testResults({ id: dealId }),
    [dealId],
  )
  const [ask, setAsk] = useState<Arm | null>(null)
  const [busy, setBusy] = useState(false)

  // Event handlers
  const handleEnd = async () => {
    if (!ask) return
    setBusy(true)
    try {
      await api.quantityBreaks.endTest({ id: dealId, keep: ask })
      toast.success(copy.ended)
      setAsk(null)
      onChanged()
    } catch (err) {
      toast.error(errorText(err, copy.endFailed))
    } finally {
      setBusy(false)
    }
  }

  // Early returns
  if (failed) return <LoadFailedState heading={copy.loadFailed} failed={failed} onRetry={retry} />
  if (loading && !data) return <DataCardSkeleton fields={0} lines={5} />
  if (!data) return null

  // Render logic
  const { test, a, b, verdict, sure } = data
  const running = test.status === 'running'
  const revenue = test.metric === 'revenue'
  const bNone = test.b.kind === 'none'
  const headline =
    verdict.kind === 'not_enough'
      ? copy.notEnough
      : verdict.kind === 'no_difference'
        ? copy.even
        : copy.leading(verdict.arm.toUpperCase())
  const leader = verdict.kind === 'ahead' ? verdict.arm : null
  const lift = verdict.kind === 'not_enough' ? null : verdict.lift
  const versions = [
    { arm: 'a' as const, title: copy.versionA, s: a },
    { arm: 'b' as const, title: copy.versionB, s: b },
  ]
  return (
    <>
      <DataCard
        title={headline}
        subtitle={verdict.kind === 'not_enough' ? copy.notEnoughBody : copy.method}
        action={
          verdict.kind === 'ahead' && verdict.confident ? <Badge>{copy.confident}</Badge> : null
        }
        bodyClassName="flex flex-col gap-3"
      >
        {lift === null ? null : (
          <p className="text-body font-medium tabular-nums">
            {revenue ? copy.lift(pct(lift)) : copy.liftOrders(pct(lift))}
          </p>
        )}
        <p className="text-caption text-muted-foreground tabular-nums">
          {copy.perVisitor(formatPaise(b.perVisitorPaise), formatPaise(a.perVisitorPaise))}
          {' · '}
          {copy.visitors(String(a.visitors), String(b.visitors))}
        </p>
        {revenue && verdict.kind === 'ahead' ? (
          <p className="text-caption text-muted-foreground">
            {verdict.confident ? copy.confidentHelp(sure) : copy.notConfident(sure)}
          </p>
        ) : null}
        {running ? (
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => setAsk('b')} className="whitespace-nowrap">
              {copy.useB}
            </Button>
            <Button variant="outline" onClick={() => setAsk('a')} className="whitespace-nowrap">
              {copy.keepA}
            </Button>
          </div>
        ) : null}
      </DataCard>
      <div className="grid gap-5 sm:grid-cols-2">
        {versions.map(({ arm, title, s }) => (
          <DataCard
            key={arm}
            title={title}
            subtitle={arm === 'b' && bNone ? copy.noDealSummary : undefined}
            action={
              leader ? (
                <Badge variant={leader === arm ? 'default' : 'secondary'}>
                  {leader === arm ? copy.ahead : copy.behind}
                </Badge>
              ) : null
            }
          >
            <dl className="grid grid-cols-2 gap-3 tabular-nums">
              <dt className="text-caption text-muted-foreground">{copy.perVisitorTitle}</dt>
              <dd className="text-right text-body font-medium">{formatPaise(s.perVisitorPaise)}</dd>
              <dt className="text-caption text-muted-foreground">{copy.rowVisitors}</dt>
              <dd className="text-right text-body">{s.visitors}</dd>
              <dt className="text-caption text-muted-foreground">{copy.rowOrders}</dt>
              <dd className="text-right text-body">{s.orders}</dd>
              <dt className="text-caption text-muted-foreground">{copy.rowConversion}</dt>
              <dd className="text-right text-body">{share(s.orders, s.visitors)}</dd>
              <dt className="text-caption text-muted-foreground">{copy.rowRevenue}</dt>
              <dd className="text-right text-body">{formatPaise(s.revenuePaise)}</dd>
            </dl>
          </DataCard>
        ))}
      </div>
      <ResultsChartCard days={data.detail.days} />
      <ResultsTiersCard detail={data.detail} bNone={bNone} />
      <ConfirmDialog
        open={ask !== null}
        onOpenChange={(open) => (open ? null : setAsk(null))}
        title={ask === 'b' ? copy.endBTitle : copy.endATitle}
        body={ask === 'b' ? (bNone ? copy.endBNoDeal : copy.endBBody) : copy.endABody}
        confirmLabel={ask === 'b' ? copy.useB : copy.keepA}
        cancelLabel={copy.cancel}
        tone="default"
        busy={busy}
        onConfirm={handleEnd}
      />
    </>
  )
}
