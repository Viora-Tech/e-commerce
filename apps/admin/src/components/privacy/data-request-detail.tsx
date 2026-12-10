'use client'

import type { DataRequestRow, PrivacyAuditEntry } from '@commerce/core'
import { daysUntilDue, requestUrgency } from '@commerce/core/privacy'
import { ShieldCheck } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import { useEffect, useState } from 'react'
import DataCard from '@/components/layout/data-card'
import Link from '@/components/layout/link'
import PageColumns from '@/components/layout/page-columns'
import PageHeader from '@/components/layout/page-header'
import SectionPageSkeleton from '@/components/layout/section-page-skeleton'
import AuditTrail from '@/components/privacy/audit-trail'
import DataRequestActions from '@/components/privacy/data-request-actions'
import DataRequestStatusBadge from '@/components/privacy/data-request-status-badge'
import {
  dataRequestDetailContent,
  dataRequestsContent,
  KIND_LABEL,
  SOURCE_LABEL,
  URGENCY_LABEL,
} from '@/data/customer-privacy'
import { useCopy } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'
import { formatDate } from '@/lib/format-date'
import { routes } from '@/lib/routes'

type DataRequestDetailProps = { id: string }

type Detail = {
  request: DataRequestRow & {
    customer: {
      id: string
      name: string | null
      email: string | null
      anonymisedAt: Date | null
    } | null
  }
  audit: PrivacyAuditEntry[]
}

type RowProps = { label: string; value: string | null | undefined }

/** One request: who asked for what, what to do next, and everything done so far. */
export default function DataRequestDetail({ id }: DataRequestDetailProps) {
  // Hooks
  const copy = useCopy(dataRequestDetailContent)
  const dataRequestsCopy = useCopy(dataRequestsContent)
  const [detail, setDetail] = useState<Detail | null>(null)
  const [failed, setFailed] = useState(false)

  const [reload, setReload] = useState(0)

  // biome-ignore lint/correctness/useExhaustiveDependencies: `reload` re-fetches after an action
  useEffect(() => {
    api.customerPrivacy
      .request({ id })
      .then(setDetail)
      .catch(() => setFailed(true))
  }, [id, reload])

  // Early returns
  if (failed) return <p className="text-body text-muted-foreground">{copy.loadFailed}</p>
  if (!detail) return <SectionPageSkeleton header={false} />

  // Render logic
  const r = detail.request
  const dueAt = new Date(r.dueAt)
  const urgency = requestUrgency({ status: r.status, dueAt }, new Date())
  const due =
    urgency === 'closed'
      ? formatDate(dueAt)
      : `${formatDate(dueAt)} (${URGENCY_LABEL[urgency](daysUntilDue(dueAt, new Date()))})`
  const cu = r.customer

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={copy.title(r.number)}
        subtitle={KIND_LABEL[r.kind]}
        back={{ label: copy.back, href: routes.settings.privacyRequests() }}
        badges={<DataRequestStatusBadge status={r.status} />}
        lead={{ kind: 'icon', node: <ShieldCheck aria-hidden="true" /> }}
      />
      <PageColumns
        main={
          <>
            <DataRequestActions
              request={r}
              customer={cu}
              onChanged={() => setReload((n) => n + 1)}
            />
            <DataCard title={copy.trail}>
              <AuditTrail entries={detail.audit} />
            </DataCard>
          </>
        }
        side={
          <>
            <DataCard title={copy.customer}>
              {cu ? (
                <div className="flex flex-col gap-2">
                  <p className="text-body">
                    {cu.anonymisedAt ? dataRequestsCopy.erasedCustomer : (cu.name ?? cu.email)}
                  </p>
                  {cu.anonymisedAt ? (
                    <p className="text-caption text-muted-foreground">{copy.erased}</p>
                  ) : (
                    <Button
                      variant="outline"
                      size="sm"
                      className="w-fit"
                      render={<Link href={`/customers/${cu.id}`} />}
                      nativeButton={false}
                    >
                      {copy.openCustomer}
                    </Button>
                  )}
                </div>
              ) : (
                <p className="text-body text-muted-foreground">{copy.noCustomer}</p>
              )}
            </DataCard>
            <DataCard title={copy.details}>
              <dl className="flex flex-col gap-3">
                <Row label={copy.kind} value={KIND_LABEL[r.kind]} />
                <Row label={copy.source} value={SOURCE_LABEL[r.source]} />
                <Row label={copy.received} value={formatDate(new Date(r.createdAt))} />
                <Row label={copy.due} value={due} />
                <Row
                  label={copy.contact}
                  value={[r.contactEmail, r.contactPhone].filter(Boolean).join(' · ') || null}
                />
                <Row label={copy.note} value={r.note} />
                <Row label={copy.resolution} value={r.resolution} />
              </dl>
            </DataCard>
          </>
        }
      />
    </div>
  )
}

/* A label over its value; nothing when the value is empty. */
function Row({ label, value }: RowProps) {
  if (!value) return null
  return (
    <div className="flex flex-col gap-0.5">
      <dt className="text-eyebrow">{label}</dt>
      <dd className="whitespace-pre-line text-body">{value}</dd>
    </div>
  )
}
