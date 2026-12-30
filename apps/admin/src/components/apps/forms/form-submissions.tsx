'use client'

import { siteConfig } from '@commerce/config/site'
import { answerLine, type CustomFormField } from '@commerce/plugin-forms/types'
import { Download } from '@commerce/ui/icons'
import { cn } from '@commerce/ui/lib/utils'
import { Button } from '@commerce/ui/shadcn/button'
import { useState } from 'react'
import { toast } from 'sonner'
import type { AppPageProps } from '@/apps/registry'
import { saveFile } from '@/components/apps/gst-invoices/save-file'
import PageHeader from '@/components/layout/page-header'
import RelativeTime from '@/components/layout/relative-time'
import ResourceTable, { type ResourceColumnSpec } from '@/components/table/resource-table'
import { formsContent } from '@/data/forms'
import { useCopy } from '@/hooks/use-copy'
import { useLoad } from '@/hooks/use-load'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'
import { PAGE_FILL_CHAIN } from '@/lib/page-fill'
import { routes } from '@/lib/routes'
import SubmissionSheet, { type SubmissionView } from './submission-sheet'

type Loaded = { title: string; fields: CustomFormField[]; rows: SubmissionView[] }

/** Forms › a form › Submissions: who sent it and when; a row opens every answer and file. */
export default function FormSubmissions({ params: { id = '' } }: AppPageProps) {
  // Hooks
  const copy = useCopy(formsContent.answers)
  const back = useCopy(formsContent.builder)
  const { data, failed, retry } = useLoad<Loaded>(async () => {
    const [form, rows] = await Promise.all([
      api.forms.custom.get({ id }),
      api.forms.custom.submissions({ id }),
    ])
    return { title: form.title, fields: form.fields, rows }
  })
  const [query, setQuery] = useState('')
  const [page, setPage] = useState(1)
  const [perPage, setPerPage] = useState<number>(siteConfig.ui.rowsPerPage.default)
  const [open, setOpen] = useState<SubmissionView | null>(null)
  const [exporting, setExporting] = useState(false)

  // Event handlers
  const handleQuery = (next: string) => {
    setQuery(next)
    setPage(1)
  }
  const handlePerPage = (next: number) => {
    setPerPage(next)
    setPage(1)
  }
  const handleExport = async () => {
    setExporting(true)
    try {
      saveFile(await api.forms.custom.exportCsv({ id }))
    } catch (err) {
      toast.error(errorText(err, copy.exportFailed))
    } finally {
      setExporting(false)
    }
  }

  // Render logic
  const cols = copy.columns
  const columns: ResourceColumnSpec<SubmissionView>[] = [
    {
      id: 'from',
      title: cols.from,
      hideable: false,
      align: 'start',
      className: 'w-64',
      sortValue: (r) => r.submitterName,
      render: (r) => (
        <span className="text-left font-medium">{r.submitterName || copy.noName}</span>
      ),
    },
    {
      id: 'email',
      title: cols.email,
      align: 'start',
      render: (r) => <span className="text-muted-foreground">{r.submitterEmail}</span>,
    },
    {
      id: 'files',
      title: cols.files,
      render: (r) => (r.files.length > 0 ? copy.files(r.files.length) : null),
    },
    {
      id: 'received',
      title: cols.received,
      sortValue: (r) => new Date(r.createdAt),
      render: (r) => <RelativeTime value={r.createdAt} />,
    },
  ]
  const needle = query.trim().toLowerCase()
  const rows = data?.rows ?? []
  const matching = rows.filter(
    (r) =>
      !needle ||
      [r.submitterName, r.submitterEmail, ...Object.values(r.data).map(answerLine)].some((v) =>
        v.toLowerCase().includes(needle),
      ),
  )
  const visible = matching.slice((page - 1) * perPage, page * perPage)

  return (
    <div className={cn('flex flex-col gap-5', PAGE_FILL_CHAIN)}>
      <PageHeader
        title={data ? `${data.title}: ${copy.title}` : copy.title}
        back={{ label: data?.title ?? back.back, href: routes.apps.page('forms', id) }}
        actions={
          <Button
            variant="outline"
            loading={exporting}
            disabled={rows.length === 0}
            onClick={handleExport}
          >
            <Download className="size-4" aria-hidden="true" />
            {copy.export}
          </Button>
        }
      />
      <ResourceTable
        fill
        resourceName={copy.resource}
        columns={columns}
        items={visible}
        getId={(r) => r.id}
        selectable={false}
        loading={data === null && !failed}
        error={failed ? { heading: copy.couldNotLoad, onRetry: retry } : undefined}
        query={query}
        onQueryChange={handleQuery}
        page={page}
        perPage={perPage}
        total={matching.length}
        onPageChange={setPage}
        onPerPageChange={handlePerPage}
        rowActions={(r) => (
          <Button variant="ghost" size="sm" onClick={() => setOpen(r)}>
            {copy.view}
          </Button>
        )}
        empty={{ heading: copy.empty, body: copy.emptyBody }}
      />
      <SubmissionSheet
        fields={data?.fields ?? []}
        submission={open}
        onClose={() => setOpen(null)}
      />
    </div>
  )
}
