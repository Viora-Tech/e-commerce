'use client'

import type { AnswerSnapshot } from '@commerce/api'
import { Bookmark, CircleAlert, FileText } from '@commerce/ui/icons'
import { Alert, AlertDescription } from '@commerce/ui/shadcn/alert'
import { Button } from '@commerce/ui/shadcn/button'
import { Card } from '@commerce/ui/shadcn/card'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import NameDialog from '@/components/fields/name-dialog'
import EmptyState from '@/components/layout/empty-state'
import PageBody from '@/components/layout/page-body'
import { analyticsContent } from '@/data/analytics'
import { useCopy, useFormat } from '@/hooks/use-copy'
import { ANSWER_SLUG, answerReport, stashedAnswer } from '@/lib/answer-report'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'
import { useRouter } from '@/lib/navigation'
import { markReportViewed } from '@/lib/report-views'
import { routes } from '@/lib/routes'
import { useStorageScope } from '@/lib/storage-scope'
import AnalyticsTopBar from './analytics-top-bar'
import ReportChart from './report-chart'
import ReportSkeleton from './report-skeleton'
import ReportTable from './report-table'

export type SavedAnswer = { id: string; name: string; snapshot: AnswerSnapshot }

type AnswerReportViewProps = {
  /** A saved answer (`?saved=`); null for the one the assistant just handed over. */
  saved: SavedAnswer | null
}

/**
 * An AI answer's table opened as a report (#102) when it cannot be written as a custom query:
 * the chart and table as the AI read them, a plain note that the numbers do not update, and
 * Save report through the usual saved-report flow (filed as a snapshot).
 */
export default function AnswerReportView({ saved: initialSaved }: AnswerReportViewProps) {
  // Hooks
  const storageScope = useStorageScope()
  const c = useCopy(analyticsContent.reports)
  const fmt = useFormat()
  const router = useRouter()
  const [saved, setSaved] = useState(initialSaved)
  /* undefined: the handed-over answer is not read yet (sessionStorage is browser-only). */
  const [handed, setHanded] = useState<AnswerSnapshot | null | undefined>(
    initialSaved ? null : undefined,
  )
  const [naming, setNaming] = useState(false)

  useEffect(() => {
    if (initialSaved) return
    setHanded(stashedAnswer(storageScope))
  }, [initialSaved, storageScope])

  useEffect(() => {
    if (saved) markReportViewed(`saved:${saved.id}`)
  }, [saved])

  // Event handlers
  const handleSave = async (name: string) => {
    const snapshot = saved?.snapshot ?? handed
    if (!snapshot) return
    try {
      const row = await api.analytics.saveReport({
        name,
        reportSlug: ANSWER_SLUG,
        range: snapshot.range
          ? { key: 'custom', from: snapshot.range.from, to: snapshot.range.to }
          : { key: 'today' },
        snapshot,
      })
      if (!row) return
      setSaved({ id: row.id, name: row.name, snapshot })
      setNaming(false)
      toast.success(c.save.saved)
      router.replace(`${routes.analytics.answer()}?saved=${row.id}`)
    } catch (err) {
      toast.error(errorText(err, String(err)))
    }
  }

  // Early returns
  const snapshot = saved?.snapshot ?? handed
  /* The handed-over answer is read in the browser: the report's skeleton until then, not a blank. */
  if (snapshot === undefined) return <ReportSkeleton actions={1} lead="note" />
  if (!snapshot) {
    return (
      <PageBody>
        <AnalyticsTopBar
          section={{ label: c.title, href: routes.analytics.reports(), icon: FileText }}
          back={routes.analytics.reports()}
          current={c.answer.title}
        />
        <EmptyState variant="dashed" size="sm" body={c.answer.empty} />
      </PageBody>
    )
  }

  // Render logic
  const title = saved?.name ?? c.answer.title
  const { report, result } = answerReport(snapshot, title)

  return (
    <PageBody>
      <AnalyticsTopBar
        section={{ label: c.title, href: routes.analytics.reports(), icon: FileText }}
        back={routes.analytics.reports()}
        current={title}
        actions={
          saved ? null : (
            <Button size="sm" onClick={() => setNaming(true)}>
              <Bookmark aria-hidden />
              {c.save.button}
            </Button>
          )
        }
      />
      <Alert tone="info">
        <CircleAlert aria-hidden="true" />
        <AlertDescription>
          {snapshot.question ? `${c.answer.asked(snapshot.question)} ` : null}
          {c.answer.snapshot(fmt.day(snapshot.answeredAt))}
        </AlertDescription>
      </Alert>
      {snapshot.chart ? <ReportChart report={report} data={result} /> : null}
      <Card className="gap-0 overflow-hidden rounded-lg p-0">
        <ReportTable report={report} data={result} />
      </Card>
      {naming ? (
        <NameDialog
          title={c.save.title}
          description={c.answer.saveHelp}
          label={c.save.name}
          cancelLabel={c.save.cancel}
          maxLength={120}
          submitLabel={c.save.confirm}
          initialName={c.answer.title}
          onCancel={() => setNaming(false)}
          onSubmit={handleSave}
        />
      ) : null}
    </PageBody>
  )
}
