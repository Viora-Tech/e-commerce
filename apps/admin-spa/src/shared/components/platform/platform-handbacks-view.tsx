import {
  RUST_HANDBACK_PERIODS,
  RUST_HANDBACK_SERVICES,
  type RustHandbackPeriod,
  type RustHandbackService,
} from '@commerce/core/platform'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@commerce/ui/shadcn/table'
import DataCard from '@/components/layout/data-card'
import PageBody from '@/components/layout/page-body'
import PageHeader from '@/components/layout/page-header'
import RelativeTime from '@/components/layout/relative-time'
import StatusChip from '@/components/layout/status-chip'
import PlatformCheckoutShadowCard from '@/components/platform/platform-checkout-shadow-card'
import PlatformTabs from '@/components/platform/platform-tabs'
import type { platformContent } from '@/data/platform'
import type { api } from '@/lib/api-client'
import { platformHref } from '@/lib/platform-params'
import { routes } from '@/lib/routes'

type PlatformHandbacksViewProps = {
  list: Awaited<ReturnType<typeof api.platform.rustHandbacks>>
  /** The storefront's Rust checkout shadow rows (last 7 days), shown above the list. */
  shadow: Awaited<ReturnType<typeof api.platform.checkoutShadow>>
  copy: typeof platformContent
  period: RustHandbackPeriod
  /** Undefined: both servers. */
  service: RustHandbackService | undefined
}

/**
 * Platform console → Rust hand-backs: what api-rs and storefront-rs handed to Next, added up per
 * path and reason, busiest first, under the checkout shadow's per-step comparison (staff only).
 * Shared by the Next page and the SPA route.
 */
export default function PlatformHandbacksView({
  list,
  shadow,
  copy,
  period,
  service,
}: PlatformHandbacksViewProps) {
  // Helpers
  const t = copy.rustHandbacks
  const base = routes.platform.rustHandbacks()
  const keepPeriod = period === '30' ? undefined : period
  const periodTabs = RUST_HANDBACK_PERIODS.map((p) => ({
    label: t.periods[p],
    href: platformHref(base, { service, days: p === '30' ? undefined : p }),
    active: period === p,
  }))
  const serviceTabs = [undefined, ...RUST_HANDBACK_SERVICES].map((s) => ({
    label: t.services[s ?? 'all'],
    href: platformHref(base, { days: keepPeriod, service: s }),
    active: service === s,
  }))

  // Render logic
  return (
    <PageBody>
      <PageHeader title={t.title} summary={t.summary} />
      <PlatformCheckoutShadowCard rows={shadow.rows} copy={copy} />
      <DataCard title={t.totals(list.totalHits, list.total)} flush>
        <PlatformTabs items={periodTabs} />
        <PlatformTabs items={serviceTabs} />
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t.columns.path}</TableHead>
              <TableHead>{t.columns.reason}</TableHead>
              <TableHead>{t.columns.server}</TableHead>
              <TableHead className="text-right">{t.columns.hits}</TableHead>
              <TableHead className="text-right">{t.columns.days}</TableHead>
              <TableHead>{t.columns.last}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {list.rows.length === 0 ? (
              <TableRow>
                <TableCell colSpan={6} className="py-10 text-center text-muted-foreground">
                  {t.empty}
                </TableCell>
              </TableRow>
            ) : (
              list.rows.map((r) => (
                <TableRow key={`${r.service} ${r.path} ${r.reason}`}>
                  <TableCell className="font-mono text-caption">{r.path}</TableCell>
                  <TableCell className="whitespace-normal text-muted-foreground">
                    {r.reason}
                  </TableCell>
                  <TableCell>
                    <StatusChip tone="neutral">
                      {t.services[r.service as RustHandbackService] ?? r.service}
                    </StatusChip>
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {r.hits.toLocaleString('en-IN')}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{r.days}</TableCell>
                  <TableCell>{r.lastAt ? <RelativeTime value={r.lastAt} /> : copy.dash}</TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </DataCard>
    </PageBody>
  )
}
