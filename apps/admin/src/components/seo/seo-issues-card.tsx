'use client'

import type { SeoIssue, SeoSeverity } from '@commerce/core'
import { CircleAlert, InfoIcon, TriangleAlert } from '@commerce/ui/icons'
import { cn } from '@commerce/ui/lib/utils'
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
import EmptyState from '@/components/layout/empty-state'
import Link from '@/components/layout/link'
import PillTabs from '@/components/layout/pill-tabs'
import StatusChip from '@/components/layout/status-chip'
import SettingsCard from '@/components/settings/settings-card'
import { seoReportContent } from '@/data/seo-report'
import { useCopy } from '@/hooks/use-copy'
import { routes } from '@/lib/routes'

type SeoIssuesCardProps = {
  issues: SeoIssue[]
}

type Filter = 'all' | SeoSeverity

const FILTERS: readonly Filter[] = ['all', 'high', 'medium', 'low']
const PAGE = 50

const SEVERITY_TONE = { high: 'danger', medium: 'attention', low: 'neutral' } as const
/** The status glyph at the start of each row (Booster's first column). */
const SEVERITY_ICON = { high: CircleAlert, medium: TriangleAlert, low: InfoIcon } as const
const ICON_TONE = {
  high: 'text-danger',
  medium: 'text-warning-foreground dark:text-warning',
  low: 'text-muted-foreground',
} as const

/** The page editor's field an issue is about, so Edit lands on it (audit #176). */
function pageField(kind: SeoIssue['kind']): string | null {
  if (kind.startsWith('title_')) return 'page-seo-title'
  if (kind.startsWith('description_')) return 'page-seo-description'
  if (kind === 'handle_bad') return 'page-handle'
  return null
}

/** Where the merchant fixes an item by hand: the right tab or field, with the way back to SEO. */
function editHref(issue: SeoIssue): string {
  if (issue.resource === 'product') {
    const tab = issue.kind === 'alt_missing' || issue.kind === 'image_missing' ? 'overview' : 'seo'
    return `${routes.products.detail(issue.id)}?tab=${tab}`
  }
  if (issue.resource === 'collection') return routes.products.collection(issue.id)
  if (issue.resource === 'menu') return routes.content.menu(issue.id)
  const field = pageField(issue.kind)
  return `${routes.onlineStore.page(issue.id)}?from=seo${field ? `&focus=${field}` : ''}`
}

/**
 * The issues as Booster SEO's report table: tabs with a count per impact, then one row per issue
 * (status glyph, impact, item, problem, Edit), most important first, 50 at a time.
 */
export default function SeoIssuesCard({ issues }: SeoIssuesCardProps) {
  // Hooks
  const copy = useCopy(seoReportContent.issues)
  const kinds = useCopy(seoReportContent.kinds)
  const [filter, setFilter] = useState<Filter>('all')
  const [shown, setShown] = useState(PAGE)

  // Event handlers
  const handleFilter = (next: Filter) => {
    setFilter(next)
    setShown(PAGE)
  }

  // Render logic
  const matching = filter === 'all' ? issues : issues.filter((i) => i.severity === filter)
  const counts = {
    all: issues.length,
    high: issues.filter((i) => i.severity === 'high').length,
    medium: issues.filter((i) => i.severity === 'medium').length,
    low: issues.filter((i) => i.severity === 'low').length,
  }
  const visible = matching.slice(0, shown)
  const rest = matching.length - visible.length

  return (
    <SettingsCard title={copy.heading} description={copy.body}>
      <div className="flex flex-col gap-3">
        <PillTabs
          variant="underline"
          label={copy.heading}
          tabs={FILTERS.map((f) => ({ value: f, label: copy.filters[f], count: counts[f] }))}
          value={filter}
          onChange={handleFilter}
          className="overflow-x-auto border-b border-border"
        />
        {matching.length === 0 ? (
          <EmptyState variant="inline" body={copy.empty} />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-8">
                  <span className="sr-only">{copy.columns.impact}</span>
                </TableHead>
                <TableHead>{copy.columns.impact}</TableHead>
                <TableHead>{copy.columns.item}</TableHead>
                <TableHead>{copy.columns.problem}</TableHead>
                <TableHead className="text-right">
                  <span className="sr-only">{copy.columns.action}</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {visible.map((issue) => {
                const Icon = SEVERITY_ICON[issue.severity]
                return (
                  <TableRow key={`${issue.kind}:${issue.id}`}>
                    <TableCell className="w-8">
                      <Icon
                        className={cn('size-4', ICON_TONE[issue.severity])}
                        aria-hidden="true"
                      />
                    </TableCell>
                    <TableCell>
                      <StatusChip tone={SEVERITY_TONE[issue.severity]}>
                        {copy.severity[issue.severity]}
                      </StatusChip>
                    </TableCell>
                    <TableCell className="max-w-64">
                      <span className="flex min-w-0 flex-col">
                        <span className="truncate font-medium text-foreground">{issue.title}</span>
                        <span className="text-caption text-muted-foreground">
                          {copy.resource[issue.resource]}
                        </span>
                      </span>
                    </TableCell>
                    <TableCell className="min-w-64 whitespace-normal text-muted-foreground">
                      {kinds[issue.kind](issue.detail)}
                    </TableCell>
                    <TableCell className="text-right">
                      <Button
                        variant="outline"
                        size="sm"
                        nativeButton={false}
                        render={<Link href={editHref(issue)} />}
                      >
                        {copy.edit}
                      </Button>
                    </TableCell>
                  </TableRow>
                )
              })}
            </TableBody>
          </Table>
        )}
        {rest > 0 ? (
          <Button variant="outline" onClick={() => setShown((n) => n + PAGE)} className="self-end">
            {copy.more(Math.min(rest, PAGE))}
          </Button>
        ) : null}
      </div>
    </SettingsCard>
  )
}
