'use client'

import { Alert, AlertDescription } from '@commerce/ui/shadcn/alert'
import { Button } from '@commerce/ui/shadcn/button'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@commerce/ui/shadcn/table'
import { useState } from 'react'
import { toast } from 'sonner'
import { CELL, HEAD } from '@/components/apps/gst-invoices/table-classes'
import LoadFailedState from '@/components/apps/shared/load-failed-state'
import DataCard from '@/components/layout/data-card'
import DataCardSkeleton from '@/components/layout/data-card-skeleton'
import Link from '@/components/layout/link'
import PageHeader from '@/components/layout/page-header'
import StatStrip from '@/components/layout/stat-strip'
import TableEmptyRow from '@/components/table/table-empty-row'
import { appsContent } from '@/data/apps'
import { codRtoContent } from '@/data/cod-rto'
import { useCopy, useFormat } from '@/hooks/use-copy'
import { useLoad } from '@/hooks/use-load'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'
import { routes } from '@/lib/routes'
import PeriodTabs, { type Period } from './period-tabs'

/**
 * The COD & RTO app's home, kept plain (owner, 28 Nov 2026): one status line, three numbers
 * (parcels returned, risky orders to check, COD orders with no answer), one main action, and
 * the PIN codes that send parcels back most.
 */
export default function OverviewPage() {
  // Hooks
  const copy = useCopy(codRtoContent)
  const apps = useCopy(appsContent)
  const f = useFormat()
  const [period, setPeriod] = useState<Period>('30')
  const { data, failed, retry, setData } = useLoad(
    () => api.codRto.overview({ days: Number(period) }),
    [period],
  )
  // Only for the status line: if this read fails the page still shows its numbers.
  const { data: settings } = useLoad(() => api.codRto.settings.get(), [])
  const [scoring, setScoring] = useState(false)

  // Event handlers
  const handleScoreOpen = async () => {
    setScoring(true)
    try {
      const r = await api.codRto.scoreOpen()
      toast.success(copy.overview.scored(r.scored, r.left))
      setData(await api.codRto.overview({ days: Number(period) }))
    } catch (err) {
      toast.error(errorText(err, String(err)))
    } finally {
      setScoring(false)
    }
  }

  // Render logic
  const o = copy.overview
  const pct = (n: number) => `${f.number(n)}%`
  const status = settings
    ? `${o.appOn} · ${settings.verification.enabled ? o.codOn : o.codOff}`
    : null

  return (
    // Essential's column, as Loyalty and Back in stock: about 50rem, centred.
    <div className="mx-auto flex w-full max-w-[50rem] flex-col gap-5">
      <PageHeader
        title={o.title}
        summary={status}
        actions={
          <>
            <PeriodTabs value={period} onChange={setPeriod} />
            <Button
              nativeButton={false}
              render={<Link href={routes.apps.page('cod-rto', 'orders')} />}
            >
              {o.viewRisky}
            </Button>
          </>
        }
      />
      {failed ? (
        <LoadFailedState
          size="page"
          heading={apps.couldNotLoad.overview}
          failed={failed}
          onRetry={retry}
        />
      ) : data ? (
        <>
          <StatStrip
            tiles={[
              {
                id: 'rto',
                label: o.rtoRate,
                value: pct(data.rto.ratePercent),
                note: o.rtoRateNote(data.rto.count, data.rto.shipments),
              },
              {
                id: 'risky',
                label: o.risky,
                value: f.number(data.openByLevel.high + data.openByLevel.medium),
                note: o.riskyNote,
              },
              {
                id: 'waiting',
                label: o.waiting,
                value: f.number(data.confirmation.pending + data.confirmation.unconfirmed),
                note: o.waitingNote,
              },
            ]}
          />
          {data.unscored > 0 ? (
            <Alert
              action={
                <Button
                  loading={scoring}
                  size="sm"
                  variant="outline"
                  disabled={scoring}
                  onClick={handleScoreOpen}
                >
                  {o.scoreOpen}
                </Button>
              }
            >
              <AlertDescription>{o.unscored(data.unscored)}</AlertDescription>
            </Alert>
          ) : null}
          <DataCard title={o.pincodesTitle} flush>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className={HEAD}>{o.columns.pincode}</TableHead>
                  <TableHead className={HEAD}>{o.columns.city}</TableHead>
                  <TableHead className={`${HEAD} text-right`}>{o.columns.shipments}</TableHead>
                  <TableHead className={`${HEAD} text-right`}>{o.columns.rto}</TableHead>
                  <TableHead className={`${HEAD} text-right`}>{o.columns.rate}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.pincodes.length === 0 ? (
                  <TableEmptyRow colSpan={5} message={o.pincodesEmpty} />
                ) : null}
                {data.pincodes.map((p) => (
                  <TableRow key={p.pincode}>
                    <TableCell className={`${CELL} font-medium tabular-nums`}>
                      {p.pincode}
                    </TableCell>
                    <TableCell className={CELL}>{p.city}</TableCell>
                    <TableCell className={`${CELL} text-right tabular-nums`}>
                      {f.number(p.shipments)}
                    </TableCell>
                    <TableCell className={`${CELL} text-right tabular-nums`}>
                      {f.number(p.rto)}
                    </TableCell>
                    <TableCell className={`${CELL} text-right tabular-nums`}>
                      {pct(p.ratePercent)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </DataCard>
        </>
      ) : (
        // Three figures and the PIN code table.
        <>
          <StatStrip tiles={[]} loading placeholders={3} />
          <DataCardSkeleton fields={0} lines={4} />
        </>
      )}
    </div>
  )
}
