'use client'

import { siteConfig } from '@commerce/config/site'
import { permissions } from '@commerce/core/permissions'
import { SERIAL_TABS, type SerialTab } from '@commerce/core/serials'
import { Button } from '@commerce/ui/shadcn/button'
import { parseAsInteger, parseAsString, parseAsStringLiteral, useQueryStates } from 'nuqs'
import { Suspense, useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import type { StoreLocation } from '@/components/inventory/location-select'
import Link from '@/components/layout/link'
import PillTabs from '@/components/layout/pill-tabs'
import ProoflyListPage from '@/components/layout/proofly-list-page'
import AddSerialsDialog from '@/components/serials/add-serials-dialog'
import { downloadSerialsCsv } from '@/components/serials/export-serials'
import ImportSerialsDialog from '@/components/serials/import-serials-dialog'
import MissingSerialsDialog from '@/components/serials/missing-serials-dialog'
import RemoveSerialsDialog from '@/components/serials/remove-serials-dialog'
import SerialCards from '@/components/serials/serial-cards'
import { serialColumns } from '@/components/serials/serial-columns'
import SerialProductFilter from '@/components/serials/serial-product-filter'
import StickersDialog from '@/components/serials/stickers-dialog'
import type { TrackedVariant } from '@/components/serials/tracked-product-row'
import ResourceTable from '@/components/table/resource-table'
import { serialsContent } from '@/data/serials'
import { useCopy, useFormat } from '@/hooks/use-copy'
import { usePermissions } from '@/hooks/use-permissions'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'
import { useRouter } from '@/lib/navigation'
import { routes } from '@/lib/routes'
import {
  parseSerialSort,
  SERIAL_DEFAULT_SORT,
  serialFilterGroups,
  serialFilterInput,
  serialListInput,
  serialSortParam,
} from '@/lib/serial-list'

type ListResult = Awaited<ReturnType<typeof api.serials.list>>
type Totals = Awaited<ReturnType<typeof api.serials.totals>>

type SerialsPageProps = {
  /** First page rendered on the server so the table never paints empty. */
  initial: {
    input: ReturnType<typeof serialListInput>
    result: ListResult
    totals: Totals
    products: TrackedVariant[]
    locations: StoreLocation[]
  }
}

type OpenDialog =
  | 'import'
  | 'missing'
  | { add: TrackedVariant | undefined }
  | { stickers: TrackedVariant }
  | null

/* Module scope, so the defaults keep one identity and the list effect runs once per change. */
const PARAMS = {
  tab: parseAsStringLiteral(SERIAL_TABS).withDefault('all'),
  query: parseAsString.withDefault(''),
  product: parseAsString,
  location: parseAsString,
  sort: parseAsString,
  page: parseAsInteger.withDefault(1),
  perPage: parseAsInteger.withDefault(siteConfig.ui.rowsPerPage.default),
}

function SerialsContent({ initial }: SerialsPageProps) {
  // Hooks
  const copy = useCopy(serialsContent)
  const fmt = useFormat()
  const router = useRouter()
  const { hasPermission } = usePermissions()
  const [q, setQ] = useQueryStates(PARAMS, { shallow: true })
  const [result, setResult] = useState(initial.result)
  const [loading, setLoading] = useState(false)
  const [failed, setFailed] = useState(false)
  const [dialog, setDialog] = useState<OpenDialog>(null)
  const [removing, setRemoving] = useState<{ ids: string[]; clear: () => void } | null>(null)
  const [exporting, setExporting] = useState(false)
  const [version, setVersion] = useState(0)
  // What is on screen; the server's first page already answers the address it was opened with.
  const shown = useRef(`0:${JSON.stringify(initial.input)}`)

  useEffect(() => {
    const input = serialListInput(q)
    const wanted = `${version}:${JSON.stringify(input)}`
    if (shown.current === wanted) return
    shown.current = wanted
    let cancelled = false
    setLoading(true)
    setFailed(false)
    api.serials
      .list(input)
      .then((r) => !cancelled && setResult(r))
      .catch(() => !cancelled && setFailed(true))
      .finally(() => !cancelled && setLoading(false))
    return () => {
      cancelled = true
    }
  }, [q, version])

  // Event handlers
  /* Serials were added or removed: the rows, the cards and the product list read again. */
  const handleChanged = () => {
    setVersion((v) => v + 1)
    router.refresh()
  }
  const handleExport = async () => {
    setExporting(true)
    try {
      const rows = await api.serials.exportRows(serialFilterInput(q))
      if (rows.length === 0) toast.error(copy.exporting.empty)
      else downloadSerialsCsv(rows, copy)
    } catch (err) {
      toast.error(errorText(err, copy.exporting.failed))
    } finally {
      setExporting(false)
    }
  }

  // Render logic
  const { totals, products, locations } = initial
  const canWrite = hasPermission(permissions.INVENTORY_WRITE)
  const tracks = totals.trackedProducts > 0
  const adding = dialog !== null && typeof dialog === 'object' && 'add' in dialog ? dialog : null
  const canAdd = canWrite && tracks
  const groups = serialFilterGroups(q, copy, locations, (patch) => setQ({ ...patch, page: 1 }))
  const narrowed = q.query !== '' || q.product !== null || q.location !== null
  const none = !narrowed && q.tab === 'all'
  const addButton = <Button onClick={() => setDialog({ add: undefined })}>{copy.add}</Button>
  const empty = !none
    ? copy.noResults
    : tracks
      ? { ...copy.empty, ...(canAdd ? { action: addButton } : {}) }
      : {
          heading: copy.off.heading,
          body: copy.off.body,
          action: (
            <Button nativeButton={false} render={<Link href={routes.products.list()} />}>
              {copy.off.action}
            </Button>
          ),
        }

  return (
    <ProoflyListPage
      title={copy.heading}
      summary={copy.summary}
      stats={<SerialCards totals={totals} onMissing={() => setDialog('missing')} />}
      actions={
        <>
          {result.counts.all > 0 ? (
            <Button variant="outline" loading={exporting} onClick={handleExport}>
              {copy.export}
            </Button>
          ) : null}
          {canAdd ? (
            <>
              <Button variant="outline" onClick={() => setDialog('import')}>
                {copy.import}
              </Button>
              {addButton}
            </>
          ) : null}
        </>
      }
    >
      <ResourceTable
        fill
        resourceName={copy.resource}
        columns={serialColumns(copy, fmt)}
        items={result.rows}
        getId={(r) => r.id}
        href={(r) => routes.stock.serialNumber(r.id)}
        selectable={canWrite}
        {...(canWrite
          ? {
              bulkActions: (ids: string[], clear: () => void) => (
                <Button variant="destructive" size="sm" onClick={() => setRemoving({ ids, clear })}>
                  {copy.remove.action}
                </Button>
              ),
            }
          : {})}
        loading={loading}
        error={failed ? { onRetry: () => setVersion((v) => v + 1) } : undefined}
        defaultSort={SERIAL_DEFAULT_SORT}
        sort={parseSerialSort(q.sort)}
        onSortChange={(s) => setQ({ sort: serialSortParam(s), page: 1 })}
        query={q.query}
        onQueryChange={(query) => setQ({ query, page: 1 }, { history: 'replace' })}
        onClearAll={() => setQ({ query: '', product: null, location: null, page: 1 })}
        filterGroups={groups}
        // The tab and the product sit outside the Filter menu; a change of either clears the ticks.
        applied={[
          { key: 'tab', label: q.tab, onRemove: () => setQ({ tab: null }) },
          { key: 'product', label: q.product ?? '', onRemove: () => setQ({ product: null }) },
        ]}
        tabs={
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
            <PillTabs<SerialTab>
              label={copy.heading}
              value={q.tab}
              onChange={(tab) => setQ({ tab, page: 1 })}
              tabs={SERIAL_TABS.map((t) => ({
                value: t,
                label: copy.tabs[t],
                count: result.counts[t],
              }))}
              className="max-w-full overflow-x-auto"
            />
            <SerialProductFilter
              products={products}
              value={q.product}
              onChange={(product) => setQ({ product, page: 1 })}
            />
          </div>
        }
        page={q.page}
        perPage={q.perPage}
        onPerPageChange={(perPage) => setQ({ perPage, page: 1 })}
        total={result.total}
        onPageChange={(page) => setQ({ page })}
        empty={empty}
        noResults={copy.noResults}
      />
      {dialog === 'missing' ? (
        <MissingSerialsDialog
          onClose={() => setDialog(null)}
          onAdd={canAdd ? (add) => setDialog({ add }) : undefined}
          onMake={canAdd ? (stickers) => setDialog({ stickers }) : undefined}
        />
      ) : null}
      <ImportSerialsDialog
        open={dialog === 'import'}
        onOpenChange={(open) => !open && setDialog(null)}
        locations={locations}
        onAdded={handleChanged}
      />
      <AddSerialsDialog
        open={adding !== null}
        onOpenChange={(open) => !open && setDialog(null)}
        locations={locations}
        product={adding?.add}
        onAdded={handleChanged}
        onMake={(stickers) => setDialog({ stickers })}
      />
      {dialog !== null && typeof dialog === 'object' && 'stickers' in dialog ? (
        <StickersDialog
          product={dialog.stickers}
          max={dialog.stickers.missing}
          onMade={handleChanged}
          onClose={() => setDialog(null)}
          onScan={() => setDialog({ add: dialog.stickers })}
        />
      ) : null}
      {removing ? (
        <RemoveSerialsDialog
          ids={removing.ids}
          open
          onOpenChange={(open) => !open && setRemoving(null)}
          onRemoved={() => {
            removing.clear()
            handleChanged()
          }}
        />
      ) : null}
    </ProoflyListPage>
  )
}

/** Stock › Serial numbers: the cards, the tabs and every unit. */
export default function SerialsPage({ initial }: SerialsPageProps) {
  return (
    <Suspense>
      <SerialsContent initial={initial} />
    </Suspense>
  )
}
