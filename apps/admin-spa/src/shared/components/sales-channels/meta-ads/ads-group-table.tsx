'use client'

import type { AdsGroupRow } from '@commerce/core'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@commerce/ui/shadcn/table'
import DataCard from '@/components/layout/data-card'
import { metaAdsContent } from '@/data/meta-ads'
import { useCopy, useFormat } from '@/hooks/use-copy'
import { perRupeeText } from '@/lib/meta-ads'

type AdsGroupTableProps = {
  title: string
  /** The first column's header: "Ad set" or "Ad". */
  nameTitle: string
  rows: AdsGroupRow[]
}

const NUM = 'text-right tabular-nums'

/** A campaign's ad sets or ads, each with spend (with GST), clicks, orders, sales, per ₹1, cost per order. */
export default function AdsGroupTable({ title, nameTitle, rows }: AdsGroupTableProps) {
  // Hooks
  const copy = useCopy(metaAdsContent)
  const f = useFormat()

  // Helpers
  const money = (v: number | null) => (v === null ? copy.none : f.moneyWhole(v))

  // Render logic
  const c = copy.detail.columns

  return (
    <DataCard title={title} count={rows.length} flush>
      {rows.length === 0 ? (
        <p className="border-hairline border-t px-4 py-4 text-body text-muted-foreground">
          {copy.detail.noAds}
        </p>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{nameTitle}</TableHead>
              <TableHead className={NUM}>{c.spend}</TableHead>
              <TableHead className={NUM}>{c.clicks}</TableHead>
              <TableHead className={NUM}>{c.orders}</TableHead>
              <TableHead className={NUM}>{c.sales}</TableHead>
              <TableHead className={NUM}>{c.perRupee}</TableHead>
              <TableHead className={NUM}>{c.costPerOrder}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((r) => (
              <TableRow key={r.id}>
                <TableCell className="max-w-[14rem]">
                  <span className="block truncate font-medium text-ink-strong">{r.name}</span>
                  {r.parent ? (
                    <span className="block truncate text-caption text-muted-foreground">
                      {r.parent}
                    </span>
                  ) : null}
                </TableCell>
                <TableCell className={NUM}>{money(r.figures.spendWithGstPaise)}</TableCell>
                <TableCell className={NUM}>{f.number(r.figures.clicks)}</TableCell>
                <TableCell className={NUM}>{f.number(r.figures.orders)}</TableCell>
                <TableCell className={NUM}>{money(r.figures.salesPaise)}</TableCell>
                <TableCell className={NUM}>
                  {perRupeeText(r.figures.returnPerRupee, f.money, copy.none)}
                </TableCell>
                <TableCell className={NUM}>{money(r.figures.costPerOrderPaise)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </DataCard>
  )
}
