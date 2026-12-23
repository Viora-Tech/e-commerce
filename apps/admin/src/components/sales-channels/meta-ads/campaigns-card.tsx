'use client'

import type { AdFigures, CampaignSummary } from '@commerce/core'
import { Button } from '@commerce/ui/shadcn/button'
import {
  Table,
  TableBody,
  TableCell,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
} from '@commerce/ui/shadcn/table'
import DataCard from '@/components/layout/data-card'
import Link from '@/components/layout/link'
import { metaAdsContent } from '@/data/meta-ads'
import { useCopy, useFormat } from '@/hooks/use-copy'
import { campaignStatus, perRupeeText } from '@/lib/meta-ads'
import { routes } from '@/lib/routes'

type CampaignsCardProps = {
  campaigns: CampaignSummary[]
  totals: AdFigures
  rangeQuery: string
}

const NUM = 'text-right tabular-nums'

/** The overview's "Campaigns" card: the top campaigns with spend, orders, sales and per ₹1, then the total. */
export default function CampaignsCard({ campaigns, totals, rangeQuery }: CampaignsCardProps) {
  // Hooks
  const copy = useCopy(metaAdsContent)
  const f = useFormat()

  // Helpers
  const sub = (row: CampaignSummary) => {
    const status = copy.campaigns.status[campaignStatus(row.status)]
    return row.dailyBudgetPaise
      ? `${status} · ${copy.campaigns.perDay(f.moneyWhole(row.dailyBudgetPaise))}`
      : status
  }

  // Render logic
  const c = copy.campaigns
  const shown = campaigns.slice(0, 6)

  return (
    <DataCard
      title={c.title}
      flush
      action={
        <Button
          variant="ghost"
          size="sm"
          nativeButton={false}
          render={<Link href={`${routes.salesChannels.metaAdsCampaigns()}${rangeQuery}`} />}
        >
          {c.viewAll}
        </Button>
      }
    >
      {shown.length === 0 ? (
        <div className="flex flex-col gap-1 border-hairline border-t px-4 py-6 text-center">
          <p className="text-body text-ink-strong">{c.empty}</p>
          <p className="text-caption text-muted-foreground">{c.emptyBody}</p>
        </div>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{c.columns.campaign}</TableHead>
              <TableHead className={NUM}>{c.columns.spend}</TableHead>
              <TableHead className={NUM}>{c.columns.orders}</TableHead>
              <TableHead className={NUM}>{c.columns.sales}</TableHead>
              <TableHead className={NUM}>{c.columns.perRupee}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {shown.map((row) => (
              <TableRow key={row.id}>
                <TableCell className="max-w-[16rem]">
                  <Link
                    href={`${routes.salesChannels.metaAdsCampaign(row.id)}${rangeQuery}`}
                    className="block truncate text-body font-medium text-ink-strong hover:underline"
                  >
                    {row.name}
                  </Link>
                  <span className="block truncate text-caption text-muted-foreground">
                    {sub(row)}
                  </span>
                </TableCell>
                <TableCell className={NUM}>{f.moneyWhole(row.figures.spendWithGstPaise)}</TableCell>
                <TableCell className={NUM}>{f.number(row.figures.orders)}</TableCell>
                <TableCell className={NUM}>{f.moneyWhole(row.figures.salesPaise)}</TableCell>
                <TableCell className={NUM}>
                  {perRupeeText(row.figures.returnPerRupee, f.money, copy.none)}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
          <TableFooter>
            <TableRow>
              <TableCell className="font-medium">{c.total(campaigns.length)}</TableCell>
              <TableCell className={NUM}>{f.moneyWhole(totals.spendWithGstPaise)}</TableCell>
              <TableCell className={NUM}>{f.number(totals.orders)}</TableCell>
              <TableCell className={NUM}>{f.moneyWhole(totals.salesPaise)}</TableCell>
              <TableCell className={NUM}>
                {perRupeeText(totals.returnPerRupee, f.money, copy.none)}
              </TableCell>
            </TableRow>
          </TableFooter>
        </Table>
      )}
    </DataCard>
  )
}
