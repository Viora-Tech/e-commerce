'use client'

import {
  PROMOTE_ANSWER,
  PROMOTE_CHANNEL_LABELS,
  type PromoteChannel,
} from '@commerce/plugin-affiliates/settings'
import { Button } from '@commerce/ui/shadcn/button'
import { Textarea } from '@commerce/ui/shadcn/textarea'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import type { AppPageProps } from '@/apps/registry'
import AffiliateProgramCard from '@/components/apps/affiliates/affiliate-program-card'
import AffiliateRowActions from '@/components/apps/affiliates/affiliate-row-actions'
import CodesCard from '@/components/apps/affiliates/codes-card'
import { commissionColumns } from '@/components/apps/affiliates/commission-columns'
import ReviewCard from '@/components/apps/affiliates/review-card'
import SignedTermsCard from '@/components/apps/affiliates/signed-terms-card'
import { statusTone } from '@/components/apps/affiliates/tones'
import LoadFailedState from '@/components/apps/shared/load-failed-state'
import BackLink from '@/components/layout/back-link'
import DataCard from '@/components/layout/data-card'
import DataCardSkeleton from '@/components/layout/data-card-skeleton'
import PageHeader from '@/components/layout/page-header'
import PageHeaderSkeleton from '@/components/layout/page-header-skeleton'
import StatStrip from '@/components/layout/stat-strip'
import StatusChip from '@/components/layout/status-chip'
import ResourceTable from '@/components/table/resource-table'
import { affiliatesContent } from '@/data/affiliates'
import { appsContent } from '@/data/apps'
import { useCopy, useFormat } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'
import { useRouter } from '@/lib/navigation'
import { routes } from '@/lib/routes'

type Detail = Awaited<ReturnType<typeof api.affiliates.get>>

/** One affiliate: their link and code, figures, application, payout details and commissions. */
export default function AffiliateDetail({ params }: AppPageProps) {
  // Hooks
  const router = useRouter()
  const copy = useCopy(affiliatesContent)
  const apps = useCopy(appsContent)
  const f = useFormat()
  const [data, setData] = useState<Detail | null>(null)
  /** The read failed: Try again instead of a blank page. */
  const [failed, setFailed] = useState(false)
  const [note, setNote] = useState('')
  const [reload, setReload] = useState(0)
  const [origin, setOrigin] = useState('')

  // biome-ignore lint/correctness/useExhaustiveDependencies: `reload` re-runs the load after a change
  useEffect(() => {
    let cancelled = false
    setFailed(false)
    api.affiliates.get({ id: params.id ?? '' }).then(
      (r) => {
        if (cancelled) return
        setData(r)
        setNote(r.affiliate.note)
      },
      () => {
        if (!cancelled) setFailed(true)
      },
    )
    api.store.origin().then((o) => {
      if (!cancelled) setOrigin(o)
    })
    return () => {
      cancelled = true
    }
  }, [params.id, reload])

  // Event handlers
  const handleChanged = () => setReload((n) => n + 1)
  const handleSaveNote = async () => {
    try {
      await api.affiliates.saveNote({ id: params.id ?? '', note })
      toast.success(copy.detail.noteSaved)
    } catch (err) {
      toast.error(errorText(err, copy.failed))
    }
  }

  // Early returns
  if (!data && failed) {
    return (
      <div className="flex flex-col gap-5">
        <BackLink href={routes.apps.page('affiliates', 'affiliates')} label={copy.detail.back} />
        <LoadFailedState
          size="page"
          heading={apps.couldNotLoad.affiliate}
          onRetry={handleChanged}
        />
      </div>
    )
  }
  if (!data) {
    // Back link, name with its actions, the figures and the two cards side by side.
    return (
      <div className="flex flex-col gap-5" aria-busy="true">
        <PageHeaderSkeleton back actions={2} />
        <StatStrip tiles={[]} loading placeholders={4} />
        <div className="grid gap-4 lg:grid-cols-2">
          <DataCardSkeleton fields={0} lines={4} />
          <DataCardSkeleton fields={2} />
        </div>
      </div>
    )
  }

  // Render logic
  const a = data.affiliate
  const t = data.totals
  const d = copy.detail
  const link = `${origin.replace(/\/+$/, '')}/?ref=${a.code}`
  const facts = [
    { label: d.link, value: link },
    { label: d.coupon, value: a.couponCode ?? d.noCoupon },
    { label: d.social, value: a.social || '—' },
    // Where they said they will share, from the signup page's channel choices.
    ...(a.answers[PROMOTE_ANSWER]
      ? [
          {
            label: d.promotes,
            value: (a.answers[PROMOTE_ANSWER] ?? '')
              .split(',')
              .map((c) => PROMOTE_CHANNEL_LABELS[c as PromoteChannel] ?? c)
              .join(', '),
          },
        ]
      : []),
    { label: d.payout, value: a.payoutHint ?? d.payoutNone },
    { label: d.panLabel, value: a.hasPan ? d.pan : d.noPan },
    { label: d.gstLabel, value: a.gstRegistered ? d.gstYes : d.gstNo },
    // Their answers to the program's own signup questions, in the form's order.
    ...(data.program?.rules.form ?? []).flatMap((q) =>
      a.answers[q.id] ? [{ label: q.label, value: a.answers[q.id] ?? '' }] : [],
    ),
    ...(a.rejectReason ? [{ label: d.rejectReason, value: a.rejectReason }] : []),
  ]

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title={a.name || a.code}
        subtitle={a.email ?? undefined}
        back={{ label: d.back, href: routes.apps.page('affiliates', 'affiliates') }}
        badges={
          <StatusChip tone={statusTone(a.status)}>{copy.status[a.status] ?? a.status}</StatusChip>
        }
        actions={
          <AffiliateRowActions
            id={a.id}
            status={a.status}
            onChanged={handleChanged}
            showOpen={false}
            buttons
            onRemoved={() => router.push(routes.apps.page('affiliates', 'affiliates'))}
          />
        }
      />
      <StatStrip
        tiles={[
          { id: 'clicks', label: d.tiles.clicks, value: f.number(t.clicks) },
          { id: 'orders', label: d.tiles.orders, value: f.number(t.orders) },
          { id: 'sales', label: d.tiles.sales, value: f.money(t.salesPaise) },
          { id: 'pending', label: d.tiles.pending, value: f.money(t.pendingPaise) },
          { id: 'owed', label: d.tiles.owed, value: f.money(t.approvedPaise) },
          { id: 'paid', label: d.tiles.paid, value: f.money(t.paidPaise) },
        ]}
      />
      {a.reviewReasons.length > 0 ? (
        <ReviewCard affiliateId={a.id} reasons={a.reviewReasons} onChanged={handleChanged} />
      ) : null}
      <div className="grid gap-4 lg:grid-cols-2">
        <dl className="flex flex-col gap-3 rounded-lg surface-card px-5 py-4">
          {facts.map((x) => (
            <div key={x.label} className="flex flex-col gap-0.5">
              <dt className="text-caption text-muted-foreground">{x.label}</dt>
              <dd className="break-all text-body">{x.value}</dd>
            </div>
          ))}
          {a.message ? (
            <div className="flex flex-col gap-0.5">
              <dt className="text-caption text-muted-foreground">{d.applied}</dt>
              <dd className="whitespace-pre-wrap text-body">{a.message}</dd>
            </div>
          ) : null}
        </dl>
        <DataCard title={d.note} bodyClassName="flex flex-col gap-3">
          <Textarea
            id="aff-note"
            aria-label={d.note}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            rows={5}
          />
          <div>
            <Button variant="outline" onClick={handleSaveNote}>
              {d.saveNote}
            </Button>
          </div>
        </DataCard>
      </div>
      <SignedTermsCard signed={data.signedTerms} source={a.source} />
      {a.status === 'approved' ? (
        <CodesCard
          affiliateId={a.id}
          code={a.code}
          couponCode={a.couponCode}
          request={a.codeRequest}
          history={data.codes}
          onChanged={handleChanged}
        />
      ) : null}
      <AffiliateProgramCard
        key={`${a.programId}-${JSON.stringify(a.rateOverride)}`}
        affiliateId={a.id}
        programId={data.program?.id ?? a.programId}
        programs={data.programs}
        programRule={data.program?.rules.commission ?? null}
        rateOverride={a.rateOverride}
        onChanged={handleChanged}
      />
      <h2 className="text-body font-semibold text-ink-strong">{d.commissions}</h2>
      <ResourceTable
        resourceName={copy.commissions.resource}
        columns={commissionColumns(copy, f, handleChanged, { withAffiliate: false })}
        items={data.ledger}
        getId={(r) => r.id}
        href={(r) => routes.orders.detail(r.orderId)}
        selectable={false}
        query=""
        onQueryChange={() => {}}
        page={1}
        perPage={Math.max(1, data.ledger.length)}
        total={data.ledger.length}
        onPageChange={() => {}}
        empty={{ heading: copy.commissions.empty }}
      />
    </div>
  )
}
