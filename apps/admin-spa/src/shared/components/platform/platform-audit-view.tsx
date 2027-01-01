import { PLATFORM_AUDIT_SOURCES, type PlatformAuditSource } from '@commerce/core/platform'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@commerce/ui/shadcn/table'
import DataCard from '@/components/layout/data-card'
import Link from '@/components/layout/link'
import PageBody from '@/components/layout/page-body'
import PageHeader from '@/components/layout/page-header'
import RelativeTime from '@/components/layout/relative-time'
import PlatformFilters from '@/components/platform/platform-filters'
import PlatformPager from '@/components/platform/platform-pager'
import PlatformTabs from '@/components/platform/platform-tabs'
import type { platformContent } from '@/data/platform'
import type { api } from '@/lib/api-client'
import { platformHref } from '@/lib/platform-params'
import { routes } from '@/lib/routes'

type PlatformAuditViewProps = {
  list: Awaited<ReturnType<typeof api.platform.audit.list>>
  copy: typeof platformContent
  source: PlatformAuditSource
  /** The filters as typed in the address (dates as `YYYY-MM-DD`). */
  filters: {
    store: string | undefined
    actor: string | undefined
    from: string | undefined
    to: string | undefined
  }
}

/**
 * Platform console → Audit log: console reads and store events, by store, actor and date (staff
 * only). Shared by the Next page and the SPA route.
 */
export default function PlatformAuditView({ list, copy, source, filters }: PlatformAuditViewProps) {
  // Helpers
  const t = copy.audit
  const base = routes.platform.audit()
  const tabs = PLATFORM_AUDIT_SOURCES.map((s) => ({
    label: t.sources[s],
    href: platformHref(base, { ...filters, source: s === 'console' ? undefined : s }),
    active: source === s,
  }))
  const keepSource = source === 'console' ? undefined : source

  // Render logic
  return (
    <PageBody>
      <PageHeader title={t.title} summary={copy.notice} />
      <DataCard title={t.title} count={list.total} flush>
        <PlatformTabs items={tabs} />
        <PlatformFilters
          action={base}
          keep={{ source: keepSource }}
          clearHref={platformHref(base, { source: keepSource })}
          fields={[
            { name: 'actor', value: filters.actor, placeholder: t.actorPlaceholder },
            { name: 'store', value: filters.store, placeholder: t.storePlaceholder },
            { name: 'from', value: filters.from, label: t.from, type: 'date' },
            { name: 'to', value: filters.to, label: t.to, type: 'date' },
          ]}
        />
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t.columns.when}</TableHead>
              <TableHead>{t.columns.actor}</TableHead>
              <TableHead>{t.columns.action}</TableHead>
              <TableHead>{t.columns.store}</TableHead>
              <TableHead>{t.columns.detail}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {list.rows.length === 0 ? (
              <TableRow>
                <TableCell colSpan={5} className="py-10 text-center text-muted-foreground">
                  {t.empty}
                </TableCell>
              </TableRow>
            ) : (
              list.rows.map((r) => (
                <TableRow key={r.id}>
                  <TableCell>
                    <RelativeTime value={r.at} />
                  </TableCell>
                  <TableCell className="max-w-56 truncate">{r.actorEmail ?? copy.dash}</TableCell>
                  <TableCell className="font-mono text-caption">{r.action}</TableCell>
                  <TableCell>
                    {r.storeId ? (
                      <Link href={routes.platform.store(r.storeId)} className="hover:underline">
                        {r.storeName ?? r.storeId}
                      </Link>
                    ) : (
                      copy.dash
                    )}
                  </TableCell>
                  <TableCell className="max-w-80 truncate text-caption text-muted-foreground">
                    {r.detail ?? copy.dash}
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
        <PlatformPager
          base={base}
          params={{ ...filters, source: keepSource }}
          page={list.page}
          pageSize={list.pageSize}
          total={list.total}
        />
      </DataCard>
    </PageBody>
  )
}
