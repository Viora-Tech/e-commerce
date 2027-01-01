'use client'

import {
  ChevronDown,
  Copy,
  Download,
  FileText,
  Pencil,
  Printer,
  Save,
  Trash2,
} from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@commerce/ui/shadcn/dropdown-menu'
import { useState } from 'react'
import NameDialog from '@/components/fields/name-dialog'
import ConfirmDialog from '@/components/layout/confirm-dialog'
import { analyticsContent } from '@/data/analytics'
import { analyticsDashboardContent } from '@/data/analytics-dashboard'
import { useCopy } from '@/hooks/use-copy'
import { downloadReportCsv } from '@/lib/report-csv'
import { routes } from '@/lib/routes'
import AnalyticsTopBar from '../analytics-top-bar'
import type { Ran } from './use-query-runner'

type QueryHeaderProps = {
  /** The saved report's name as edited (unsaved until Save), or null for a new query. */
  name: string | null
  ran: Ran | null
  /** Saves a new report (also "Save as new" on a saved one); false keeps the dialog open. */
  onSaveNew: (name: string) => Promise<boolean>
  /** Renames the saved query locally; Save in the bar stores it. */
  onRename: (name: string) => void
  onDelete: () => Promise<void>
}

type Dialog = 'save' | 'saveAs' | 'rename' | 'delete' | null

const fileName = (name: string | null) =>
  `${
    (name ?? 'custom-query')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'custom-query'
  }.csv`

/**
 * The custom query page's bar, as Shopify's "Reports / New exploration": the ‹ button, the
 * saved name or "New exploration", More actions (Export, Print, Rename, Delete) and Save.
 */
export default function QueryHeader({
  name,
  ran,
  onSaveNew,
  onRename,
  onDelete,
}: QueryHeaderProps) {
  // Hooks
  const copy = useCopy(analyticsContent.query)
  const { rename, save: nameCopy } = useCopy(analyticsContent.reports)
  const dash = useCopy(analyticsDashboardContent)
  const [dialog, setDialog] = useState<Dialog>(null)

  // Event handlers
  const handleSaveNew = async (next: string) => {
    if (await onSaveNew(next)) setDialog(null)
  }

  const handleRename = async (next: string) => {
    onRename(next)
    setDialog(null)
  }

  const handleDelete = async () => {
    await onDelete()
    setDialog(null)
  }

  // Render logic
  const saved = name !== null

  return (
    <>
      <AnalyticsTopBar
        section={{
          label: dash.reportsList.title,
          href: routes.analytics.reports(),
          icon: FileText,
        }}
        back={routes.analytics.reports()}
        current={name ?? dash.newExploration}
        actions={
          <>
            <DropdownMenu>
              <DropdownMenuTrigger render={<Button variant="outline" size="sm" />}>
                {dash.more}
                <ChevronDown aria-hidden="true" data-icon="inline-end" />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="min-w-44">
                <DropdownMenuItem
                  disabled={!ran}
                  onClick={() => ran && downloadReportCsv(fileName(name), ran.report, ran.result)}
                >
                  <Download aria-hidden="true" />
                  {dash.export}
                </DropdownMenuItem>
                <DropdownMenuItem onClick={() => window.print()}>
                  <Printer aria-hidden="true" />
                  {dash.print}
                </DropdownMenuItem>
                {saved ? (
                  <>
                    <DropdownMenuItem onClick={() => setDialog('rename')}>
                      <Pencil aria-hidden="true" />
                      {rename.title}
                    </DropdownMenuItem>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem variant="destructive" onClick={() => setDialog('delete')}>
                      <Trash2 aria-hidden="true" />
                      {copy.save.delete}
                    </DropdownMenuItem>
                  </>
                ) : null}
              </DropdownMenuContent>
            </DropdownMenu>
            {saved ? (
              <Button variant="outline" size="sm" onClick={() => setDialog('saveAs')}>
                <Copy />
                {copy.save.saveAs}
              </Button>
            ) : (
              <Button size="sm" onClick={() => setDialog('save')}>
                <Save />
                {copy.save.button}
              </Button>
            )}
          </>
        }
      />
      {dialog === 'save' || dialog === 'saveAs' ? (
        <NameDialog
          title={copy.save.title}
          description={copy.save.help}
          label={nameCopy.name}
          cancelLabel={nameCopy.cancel}
          maxLength={120}
          submitLabel={copy.save.confirm}
          initialName={dialog === 'saveAs' && name ? copy.save.copyName(name) : ''}
          onCancel={() => setDialog(null)}
          onSubmit={handleSaveNew}
        />
      ) : null}
      {dialog === 'rename' && name ? (
        <NameDialog
          title={rename.title}
          label={nameCopy.name}
          cancelLabel={nameCopy.cancel}
          maxLength={120}
          submitLabel={rename.confirm}
          initialName={name}
          onCancel={() => setDialog(null)}
          onSubmit={handleRename}
        />
      ) : null}
      <ConfirmDialog
        open={dialog === 'delete'}
        onOpenChange={(open) => !open && setDialog(null)}
        title={copy.save.deleteTitle(name ?? '')}
        body={copy.save.deleteBody}
        confirmLabel={copy.save.delete}
        cancelLabel={copy.save.cancel}
        tone="destructive"
        onConfirm={handleDelete}
      />
    </>
  )
}
