'use client'

import { cn } from '@commerce/ui/lib/utils'
import { Button } from '@commerce/ui/shadcn/button'
import { useState } from 'react'
import CreateFormDialog from '@/components/apps/forms/create-form-dialog'
import FormStatusChip from '@/components/apps/forms/form-status-chip'
import Link from '@/components/layout/link'
import PageHeader from '@/components/layout/page-header'
import RelativeTime from '@/components/layout/relative-time'
import ResourceTable, { type ResourceColumnSpec } from '@/components/table/resource-table'
import { formsContent } from '@/data/forms'
import { useCopy, useFormat } from '@/hooks/use-copy'
import { useLoad } from '@/hooks/use-load'
import { api } from '@/lib/api-client'
import { PAGE_FILL_CHAIN } from '@/lib/page-fill'
import { routes } from '@/lib/routes'

type Row = Awaited<ReturnType<typeof api.forms.custom.list>>[number]

/** Forms › Forms: the forms the merchant built, with link, status and how many answers each has. */
export default function FormsList() {
  // Hooks
  const copy = useCopy(formsContent.list)
  const f = useFormat()
  const { data: rows, failed, retry } = useLoad(() => api.forms.custom.list())
  const [query, setQuery] = useState('')
  const [creating, setCreating] = useState(false)

  // Render logic
  const cols = copy.columns
  const columns: ResourceColumnSpec<Row>[] = [
    {
      id: 'title',
      title: cols.title,
      hideable: false,
      align: 'start',
      className: 'w-72',
      sortValue: (r) => r.title,
      render: (r) => (
        <span className="block max-w-72 truncate text-left font-medium" title={r.title}>
          {r.title}
        </span>
      ),
    },
    {
      id: 'link',
      title: cols.link,
      align: 'start',
      render: (r) => (
        <span className="block max-w-64 truncate font-mono text-muted-foreground">/forms/{r.slug}</span>
      ),
    },
    {
      id: 'status',
      title: cols.status,
      render: (r) => <FormStatusChip status={r.status} />,
    },
    {
      id: 'submissions',
      title: cols.submissions,
      sortValue: (r) => r.submissions,
      render: (r) => f.number(r.submissions),
    },
    {
      id: 'created',
      title: cols.created,
      sortValue: (r) => new Date(r.createdAt),
      render: (r) => <RelativeTime value={r.createdAt} />,
    },
  ]
  const needle = query.trim().toLowerCase()
  const matching = (rows ?? []).filter(
    (r) => !needle || [r.title, r.slug].some((v) => v.toLowerCase().includes(needle)),
  )

  return (
    <div className={cn('flex flex-col gap-5', PAGE_FILL_CHAIN)}>
      <PageHeader
        title={copy.title}
        summary={copy.summary}
        actions={<Button onClick={() => setCreating(true)}>{copy.create}</Button>}
      />
      <ResourceTable
        fill
        resourceName={copy.resource}
        columns={columns}
        items={matching}
        getId={(r) => r.id}
        href={(r) => routes.apps.page('forms', r.id)}
        selectable={false}
        loading={rows === null && !failed}
        error={failed ? { heading: copy.couldNotLoad, onRetry: retry } : undefined}
        query={query}
        onQueryChange={setQuery}
        page={1}
        perPage={Math.max(1, matching.length)}
        total={matching.length}
        onPageChange={() => {}}
        empty={{
          heading: copy.empty,
          body: copy.emptyBody,
          action: <Button onClick={() => setCreating(true)}>{copy.create}</Button>,
        }}
      />
      <p className="text-caption text-muted-foreground">
        <Link className="underline" href={routes.apps.page('forms', 'contact')}>
          {copy.contactLink}
        </Link>
      </p>
      <CreateFormDialog open={creating} onOpenChange={setCreating} />
    </div>
  )
}
