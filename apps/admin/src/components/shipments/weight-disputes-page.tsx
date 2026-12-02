'use client'

import { Copy, Upload } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@commerce/ui/shadcn/select'
import { parseAsInteger, parseAsString, useQueryStates } from 'nuqs'
import { Suspense, useEffect, useState } from 'react'
import { toast } from 'sonner'
import PageBody from '@/components/layout/page-body'
import PageHeader from '@/components/layout/page-header'
import ResourceTable from '@/components/table/resource-table'
import { courierRechargesContent } from '@/data/courier-recharges'
import { shipmentsContent } from '@/data/shipments'
import { useClipboard } from '@/hooks/use-clipboard'
import { useCopy, useFormat } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'
import { routes } from '@/lib/routes'
import { parseRowsPerPage } from '@/lib/rows-per-page'
import CourierBillImportDialog from './courier-bill-import-dialog'
import { type WeightDisputeRow, weightDisputeColumns } from './weight-dispute-columns'

type Couriers = { id: string; label: string }[]

const ALL = 'all'

function WeightDisputesContent() {
  // Hooks
  const copy = useCopy(courierRechargesContent)
  const shipments = useCopy(shipmentsContent)
  const fmt = useFormat()
  const { copyText } = useClipboard()
  const [q, setQ] = useQueryStates(
    {
      query: parseAsString.withDefault(''),
      courier: parseAsString,
      page: parseAsInteger.withDefault(1),
      perPage: parseAsInteger,
    },
    { shallow: true },
  )
  const [rows, setRows] = useState<WeightDisputeRow[]>([])
  const [total, setTotal] = useState(0)
  const [extraPaise, setExtraPaise] = useState(0)
  const [loading, setLoading] = useState(true)
  const [failed, setFailed] = useState(false)
  const [selected, setSelected] = useState<string[]>([])
  const [couriers, setCouriers] = useState<Couriers>([])
  const [importing, setImporting] = useState(false)
  const [reloadKey, setReloadKey] = useState(0)
  // Courier names: the store's enabled couriers, for the filter and the import.
  useEffect(() => {
    let live = true
    api.store.getShipping().then(
      (r) => {
        if (!live) return
        const names = new Map(r.available.map((p) => [p.id, p.label]))
        setCouriers(r.settings.enabled.map((id) => ({ id, label: names.get(id) ?? id })))
      },
      () => undefined,
    )
    return () => {
      live = false
    }
  }, [])
  useEffect(() => {
    if (reloadKey < 0) return
    let live = true
    setLoading(true)
    api.shipments
      .weightDisputes({
        page: q.page,
        perPage: parseRowsPerPage(q.perPage),
        search: q.query || undefined,
        provider: q.courier ?? undefined,
      })
      .then(
        (r) => {
          if (!live) return
          setFailed(false)
          setRows(r.items)
          setTotal(r.total)
          setExtraPaise(r.extraPaise)
        },
        () => {
          if (!live) return
          setFailed(true)
          setRows([])
          setTotal(0)
        },
      )
      .finally(() => live && setLoading(false))
    return () => {
      live = false
    }
  }, [q, reloadKey])

  // Helpers
  const courierName = (id: string) => couriers.find((c) => c.id === id)?.label ?? id

  // Event handlers
  const handleCopyWaybills = async (ids: string[]) => {
    const waybills = rows.filter((r) => ids.includes(r.id)).map((r) => r.waybill)
    if (await copyText(waybills.join('\n'))) toast.success(copy.disputes.copied(waybills.length))
    else toast.error(copy.disputes.copyFailed)
  }
  const handleCourier = (value: string) => setQ({ courier: value === ALL ? null : value, page: 1 })
  const handleImported = () => setReloadKey((k) => k + 1)

  // Render logic
  const d = copy.disputes
  const courierItems = {
    [ALL]: d.allCouriers,
    ...Object.fromEntries(couriers.map((c) => [c.id, c.label])),
  }

  return (
    <PageBody>
      <PageHeader
        title={d.title}
        subtitle={d.subtitle}
        summary={total > 0 ? d.summary(total, fmt.money(extraPaise)) : undefined}
        back={{ label: shipments.title, href: routes.orders.shipments() }}
        actions={
          <Button onClick={() => setImporting(true)} disabled={couriers.length === 0}>
            <Upload aria-hidden="true" />
            {copy.import.button}
          </Button>
        }
      />
      <ResourceTable
        resourceName={d.resource}
        columns={weightDisputeColumns(copy, fmt, courierName)}
        items={rows}
        getId={(r) => r.id}
        href={(r) => routes.orders.detail(r.orderId)}
        loading={loading}
        query={q.query}
        onQueryChange={(next) => setQ({ query: next, page: 1 })}
        views={
          couriers.length > 1 ? (
            <Select
              items={courierItems}
              value={q.courier ?? ALL}
              onValueChange={(v) => v && handleCourier(String(v))}
            >
              <SelectTrigger className="w-48" aria-label={d.columns.courier}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {Object.entries(courierItems).map(([id, label]) => (
                  <SelectItem key={id} value={id}>
                    {label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          ) : undefined
        }
        page={q.page}
        perPage={parseRowsPerPage(q.perPage)}
        total={total}
        onPageChange={(p) => setQ({ page: p })}
        onPerPageChange={(n) => setQ({ perPage: n, page: 1 })}
        selection={{ ids: selected, onChange: setSelected }}
        bulkActions={(ids) => (
          <Button size="sm" variant="outline" onClick={() => handleCopyWaybills(ids)}>
            <Copy aria-hidden="true" />
            {d.copyWaybills}
          </Button>
        )}
        error={failed ? { onRetry: () => setReloadKey((k) => k + 1) } : undefined}
        empty={{ heading: d.empty, body: d.emptyBody }}
      />
      <CourierBillImportDialog
        open={importing}
        onOpenChange={setImporting}
        couriers={couriers}
        onImported={handleImported}
      />
    </PageBody>
  )
}

/**
 * Orders › Shipments › Weight disputes: every parcel the courier charged more than booked or at
 * a higher weight than sent, newest charge first, with the AWB to copy, sent against charged
 * weight, the extra ₹ and when; tick rows to copy their AWBs for the courier's dispute form.
 * "Import courier bill" brings in a wallet or billing export.
 */
export default function WeightDisputesPage() {
  return (
    <Suspense>
      <WeightDisputesContent />
    </Suspense>
  )
}
