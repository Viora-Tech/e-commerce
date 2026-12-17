'use client'

import { useState } from 'react'
import ProoflyListPage from '@/components/layout/proofly-list-page'
import ResourceTable from '@/components/table/resource-table'
import ViewSelect from '@/components/table/view-select'
import { returnsContent } from '@/data/returns'
import { brandClaimContent } from '@/data/warranty-claims'
import { useCopy, useFormat } from '@/hooks/use-copy'
import { useLoad } from '@/hooks/use-load'
import { api } from '@/lib/api-client'
import { routes } from '@/lib/routes'
import { parseRowsPerPage } from '@/lib/rows-per-page'
import BrandAnswerDialog from './brand-answer-dialog'
import { brandClaimColumns, LATE_DAYS, type WaitingBrandClaim } from './brand-claim-columns'
import { daysBetween } from './brand-claim-days'

/** Every claim a brand has not answered, the longest wait first (a short list, searched here). */
export default function BrandClaimsPage() {
  // Hooks
  const content = useCopy(brandClaimContent)
  const { title: back } = useCopy(returnsContent)
  const fmt = useFormat()
  const [query, setQuery] = useState('')
  const [page, setPage] = useState(1)
  const [perPage, setPerPage] = useState(() => parseRowsPerPage(null))
  const [answering, setAnswering] = useState<WaitingBrandClaim | null>(null)
  const { data, failed, loading, retry } = useLoad(() => api.aftercare.listBrandClaims())

  // Helpers
  const copy = content.page
  const now = new Date()
  const all = data ?? []
  const asked = query.trim().replace(/^#/, '').toLowerCase()
  const found = all.filter((r) =>
    [r.label, String(r.orderNumber), r.item, r.variantTitle ?? '', r.brand, r.serialNumber ?? '']
      .join(' ')
      .toLowerCase()
      .includes(asked),
  )

  // Event handlers
  const handleQuery = (next: string) => {
    setQuery(next)
    setPage(1)
  }
  const handlePerPage = (n: number) => {
    setPerPage(parseRowsPerPage(n))
    setPage(1)
  }
  const handleSaved = () => {
    setAnswering(null)
    retry()
  }

  // Render logic
  const late = all.filter((r) => daysBetween(r.sentAt, now) > LATE_DAYS).length

  return (
    <ProoflyListPage
      title={copy.title}
      summary={data ? (all.length > 0 ? copy.subtitle(all.length, late) : copy.none) : undefined}
      back={{ label: back, href: routes.orders.returns() }}
    >
      <ResourceTable
        fill
        resourceName={copy.resource}
        columns={brandClaimColumns(copy, fmt, now, {
          label: content.addAnswer,
          onAnswer: setAnswering,
        })}
        items={found.slice((page - 1) * perPage, page * perPage)}
        getId={(r) => r.id}
        href={(r) => routes.orders.returnDetail(r.id)}
        loading={loading}
        query={query}
        onQueryChange={handleQuery}
        views={
          <ViewSelect<'waiting'>
            label={copy.columns.waiting}
            value="waiting"
            onChange={() => undefined}
            formatCount={fmt.number}
            options={[{ value: 'waiting', label: copy.columns.waiting, count: all.length }]}
          />
        }
        page={page}
        perPage={perPage}
        total={found.length}
        onPageChange={setPage}
        onPerPageChange={handlePerPage}
        error={failed ? { onRetry: retry } : undefined}
        empty={{ heading: copy.none, body: copy.noneBody }}
      />
      {answering ? (
        <BrandAnswerDialog
          returnId={answering.id}
          askedPaise={answering.askedPaise}
          creditPaise={null}
          creditMethod={null}
          claimNumber={answering.claimNumber}
          onClose={() => setAnswering(null)}
          onSaved={handleSaved}
        />
      ) : null}
    </ProoflyListPage>
  )
}
