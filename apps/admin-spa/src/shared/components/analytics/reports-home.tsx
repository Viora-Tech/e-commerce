'use client'

import type { ReportDefinition } from '@commerce/api'
import { siteConfig } from '@commerce/config/site'
import { ArrowDown, ArrowUp, ArrowUpDown, FileText } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import { Card } from '@commerce/ui/shadcn/card'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@commerce/ui/shadcn/dropdown-menu'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import NameDialog from '@/components/fields/name-dialog'
import SearchField from '@/components/fields/search-field'
import ConfirmDialog from '@/components/layout/confirm-dialog'
import EmptyState from '@/components/layout/empty-state'
import Link from '@/components/layout/link'
import PageBody from '@/components/layout/page-body'
import { analyticsContent } from '@/data/analytics'
import { analyticsDashboardContent } from '@/data/analytics-dashboard'
import { useCopy } from '@/hooks/use-copy'
import { rangeQuery } from '@/lib/analytics-range'
import { ANSWER_SLUG } from '@/lib/answer-report'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'
import { type ReportViews, readReportViews } from '@/lib/report-views'
import { routes } from '@/lib/routes'
import AnalyticsTopBar from './analytics-top-bar'
import ReportsListRow, { type ReportListItem } from './reports-list-row'

type Saved = Awaited<ReturnType<typeof api.analytics.savedReports>>[number]

type ReportsHomeProps = {
  reports: readonly ReportDefinition[]
  saved: Saved[]
}

type SortKey = 'name' | 'category' | 'viewed' | 'creator'

const SORTS: readonly SortKey[] = ['name', 'category', 'viewed', 'creator']
const HEAD = 'h-9 px-3 text-left text-caption font-medium text-muted-foreground'

function savedHref(saved: Saved): string {
  if (saved.reportSlug === 'query') return `${routes.analytics.query()}?saved=${saved.id}`
  if (saved.reportSlug === ANSWER_SLUG) return `${routes.analytics.answer()}?saved=${saved.id}`
  return `${routes.analytics.report(saved.reportSlug)}${rangeQuery(saved.range)}`
}

function compareBy(key: SortKey): (a: ReportListItem, b: ReportListItem) => number {
  if (key === 'viewed') return (a, b) => (a.viewed ?? '').localeCompare(b.viewed ?? '')
  return (a, b) => a[key].localeCompare(b[key])
}

/**
 * Analytics → Reports, laid out as Shopify's: the slim "Reports" bar with New exploration, a
 * full-width search box with a sort button, then one table of every report (saved ones and the
 * ready-made ones) with its category, when it was last opened here and who made it. Saved
 * reports get a ⋯ menu on hover to rename or delete them.
 */
export default function ReportsHome({ reports, saved: initialSaved }: ReportsHomeProps) {
  // Hooks
  const copy = useCopy(analyticsDashboardContent)
  const legacy = useCopy(analyticsContent.reports)
  const [saved, setSaved] = useState(initialSaved)
  const [renaming, setRenaming] = useState<Saved | null>(null)
  const [deleting, setDeleting] = useState<Saved | null>(null)
  const [query, setQuery] = useState('')
  const [sort, setSort] = useState<SortKey>('viewed')
  const [descending, setDescending] = useState(true)
  const [views, setViews] = useState<ReportViews>({})

  useEffect(() => {
    setViews(readReportViews())
  }, [])

  // Helpers
  const categoryOf = (slug: string) => {
    if (slug === 'query') return copy.reportsList.custom
    if (slug === ANSWER_SLUG) return copy.reportsList.answer
    const report = reports.find((r) => r.slug === slug)
    return report ? legacy.categories[report.category] : copy.reportsList.custom
  }

  // Event handlers
  const handleRename = async (name: string) => {
    if (!renaming) return
    try {
      await api.analytics.renameSavedReport({ id: renaming.id, name })
      setSaved((all) => all.map((s) => (s.id === renaming.id ? { ...s, name } : s)))
      toast.success(legacy.saved.renamed)
      setRenaming(null)
    } catch (err) {
      toast.error(errorText(err, String(err)))
    }
  }
  const handleDelete = async () => {
    if (!deleting) return
    try {
      await api.analytics.deleteSavedReport({ id: deleting.id })
      setSaved((all) => all.filter((s) => s.id !== deleting.id))
      toast.success(legacy.saved.deleted)
    } catch (err) {
      toast.error(errorText(err, String(err)))
    } finally {
      setDeleting(null)
    }
  }
  const handleSort = (next: unknown) => {
    if ((SORTS as readonly unknown[]).includes(next)) setSort(next as SortKey)
  }

  const sortOf = (key: SortKey) =>
    sort === key ? (descending ? 'descending' : 'ascending') : undefined
  const arrow = (key: SortKey) => {
    if (sort !== key) return null
    const Icon = descending ? ArrowDown : ArrowUp
    return <Icon aria-hidden="true" className="ml-1 inline size-3.5 align-[-0.125rem]" />
  }

  // Render logic
  const c = copy.reportsList
  const items: ReportListItem[] = [
    ...saved.map((s) => ({
      key: `saved:${s.id}`,
      name: s.name,
      category: categoryOf(s.reportSlug),
      href: savedHref(s),
      viewed: views[`saved:${s.id}`] ?? null,
      creator: c.team,
      saved: { onRename: () => setRenaming(s), onDelete: () => setDeleting(s) },
    })),
    ...reports
      .filter((r) => r.available)
      .map((r) => ({
        key: `report:${r.slug}`,
        name: r.title,
        category: legacy.categories[r.category],
        href: routes.analytics.report(r.slug),
        viewed: views[`report:${r.slug}`] ?? null,
        creator: siteConfig.brand.name,
      })),
  ]
  const q = query.trim().toLowerCase()
  const shown = items
    .filter((i) => !q || `${i.name} ${i.category}`.toLowerCase().includes(q))
    .sort((a, b) => {
      const order = compareBy(sort)(a, b)
      /* Unviewed reports keep the catalogue order under the viewed ones (Shopify's list). */
      if (order === 0) return 0
      return descending ? -order : order
    })

  return (
    <PageBody>
      <AnalyticsTopBar
        section={{ label: c.title, href: routes.analytics.reports(), icon: FileText }}
        actions={
          <Button size="sm" nativeButton={false} render={<Link href={routes.analytics.query()} />}>
            {copy.newExploration}
          </Button>
        }
      />
      <Card className="gap-0 overflow-hidden rounded-lg p-0">
        <div className="flex items-center gap-2 border-b px-2 py-2">
          <SearchField
            size="sm"
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={c.search}
            aria-label={c.search}
            className="flex-1 border-transparent shadow-none"
          />
          <DropdownMenu>
            <DropdownMenuTrigger
              aria-label={c.sort}
              render={<Button variant="outline" size="icon-sm" />}
            >
              <ArrowUpDown aria-hidden="true" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="min-w-44">
              <DropdownMenuRadioGroup value={sort} onValueChange={handleSort}>
                {SORTS.map((key) => (
                  <DropdownMenuRadioItem key={key} value={key}>
                    {c.sortBy[key]}
                  </DropdownMenuRadioItem>
                ))}
              </DropdownMenuRadioGroup>
              <DropdownMenuSeparator />
              <DropdownMenuRadioGroup
                value={descending ? 'desc' : 'asc'}
                onValueChange={(v) => setDescending(v === 'desc')}
              >
                <DropdownMenuRadioItem value="asc">
                  {sort === 'viewed' ? c.ascending : c.ascendingText}
                </DropdownMenuRadioItem>
                <DropdownMenuRadioItem value="desc">
                  {sort === 'viewed' ? c.descending : c.descendingText}
                </DropdownMenuRadioItem>
              </DropdownMenuRadioGroup>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
        <table className="w-full table-fixed border-collapse text-body">
          <thead className="bg-muted/60">
            <tr>
              <th className={HEAD} aria-sort={sortOf('name')}>
                {c.columns.name}
                {arrow('name')}
              </th>
              <th className={`${HEAD} hidden w-[22%] sm:table-cell`} aria-sort={sortOf('category')}>
                {c.columns.category}
                {arrow('category')}
              </th>
              <th className={`${HEAD} hidden w-[16%] md:table-cell`} aria-sort={sortOf('viewed')}>
                {c.columns.viewed}
                {arrow('viewed')}
              </th>
              <th className={`${HEAD} hidden w-[16%] lg:table-cell`} aria-sort={sortOf('creator')}>
                {c.columns.creator}
                {arrow('creator')}
              </th>
              <th className="w-12" />
            </tr>
          </thead>
          <tbody>
            {shown.map((item) => (
              <ReportsListRow key={item.key} item={item} />
            ))}
          </tbody>
        </table>
        {shown.length === 0 ? (
          <div className="border-t">
            <EmptyState variant="plain" body={c.noMatch} />
          </div>
        ) : null}
      </Card>
      {renaming ? (
        <NameDialog
          title={legacy.rename.title}
          label={legacy.save.name}
          cancelLabel={legacy.save.cancel}
          maxLength={120}
          submitLabel={legacy.rename.confirm}
          initialName={renaming.name}
          onCancel={() => setRenaming(null)}
          onSubmit={handleRename}
        />
      ) : null}
      <ConfirmDialog
        tone="destructive"
        open={deleting !== null}
        onOpenChange={(open) => !open && setDeleting(null)}
        title={legacy.remove.title(deleting?.name ?? '')}
        body={legacy.remove.body}
        confirmLabel={legacy.remove.confirm}
        cancelLabel={legacy.remove.cancel}
        onConfirm={handleDelete}
      />
    </PageBody>
  )
}
