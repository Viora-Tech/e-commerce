import type { CampaignRow } from '@commerce/api'
import { formatNumber } from '@commerce/money'
import { Button } from '@commerce/ui/shadcn/button'
import { Card } from '@commerce/ui/shadcn/card'
import { TableCell } from '@commerce/ui/shadcn/table'
import Link from '@/components/layout/link'
import StatusChip from '@/components/layout/status-chip'
import LinkRow from '@/components/table/link-row'
import SimpleTable from '@/components/table/simple-table'
import { growthOverviewContent } from '@/data/growth'
import { growthAttributionContent } from '@/data/growth-home'
import { useCopy } from '@/hooks/use-copy'
import { formatPaiseWhole } from '@/lib/money'
import MetricLabel from './metric-label'

type TopCampaignsCardProps = {
  rows: CampaignRow[]
  /** Shopify's "View all": the Campaigns page. */
  viewAllHref?: string
}

/**
 * Shopify Attribution's "Top performing marketing campaigns": the top 10 by total sales (tagged
 * links, email and WhatsApp sends, automations) under a one-line insight, View all on the
 * heading, and "No data for this date range" in the same tall card when there are none.
 */
export default function TopCampaignsCard({ rows, viewAllHref }: TopCampaignsCardProps) {
  // Hooks
  const copy = useCopy(growthAttributionContent)
  const overview = useCopy(growthOverviewContent)

  // Helpers
  const channelLabel = (row: CampaignRow): string =>
    row.kind !== 'utm'
      ? overview.campaigns.kinds[row.kind]
      : [row.source, row.medium].filter(Boolean).join(' / ') || '-'

  // Render logic
  const c = copy.campaigns.columns
  const lead = rows.find((r) => r.salesPaise > 0)

  return (
    <Card inset={5} gap={3} className="min-w-0">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2>
          <MetricLabel help={copy.campaigns.help} className="text-body-strong text-foreground">
            {copy.campaigns.title}
          </MetricLabel>
        </h2>
        {viewAllHref ? (
          <Button
            variant="ghost"
            size="sm"
            nativeButton={false}
            render={<Link href={viewAllHref} />}
          >
            {copy.viewAll}
          </Button>
        ) : null}
      </div>
      {rows.length === 0 ? (
        <p className="flex h-72 items-center justify-center text-body text-muted-foreground">
          {copy.noData}
        </p>
      ) : (
        <>
          {lead ? (
            <p className="text-body text-muted-foreground">
              {copy.campaigns.insight(lead.name, formatPaiseWhole(lead.salesPaise))}
            </p>
          ) : null}
          <div className="-mx-5 min-h-60">
            <SimpleTable
              columns={[
                { key: 'campaign', label: c.campaign },
                { key: 'channel', label: c.channel },
                { key: 'sessions', label: c.sessions, align: 'end' },
                { key: 'orders', label: c.orders, align: 'end' },
                { key: 'sales', label: c.sales, align: 'end' },
              ]}
            >
              {rows.map((row) => (
                <LinkRow href={row.href ?? undefined} key={row.key}>
                  <TableCell className="max-w-64 truncate font-medium">
                    {row.href ? (
                      <Link href={row.href} className="hover:underline">
                        {row.name}
                      </Link>
                    ) : (
                      row.name
                    )}
                  </TableCell>
                  <TableCell>
                    {row.kind === 'utm' ? (
                      <span className="text-muted-foreground">{channelLabel(row)}</span>
                    ) : (
                      <StatusChip dot={false}>{channelLabel(row)}</StatusChip>
                    )}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {formatNumber(row.sessions)}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {formatNumber(row.orders)}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {formatPaiseWhole(row.salesPaise)}
                  </TableCell>
                </LinkRow>
              ))}
            </SimpleTable>
          </div>
        </>
      )}
    </Card>
  )
}
