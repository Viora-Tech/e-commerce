'use client'

import { Download, ExternalLink, ReceiptIcon } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import { TableCell, TableRow } from '@commerce/ui/shadcn/table'
import { Tabs, TabsList, TabsTrigger } from '@commerce/ui/shadcn/tabs'
import { useState } from 'react'
import { toast } from 'sonner'
import EmptyState from '@/components/layout/empty-state'
import StatusChip from '@/components/layout/status-chip'
import SimpleTable from '@/components/table/simple-table'
import { billingContent } from '@/data/billing'
import { billingPageContent } from '@/data/billing-page'
import { useCopy, useFormat } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'
import { billAmount } from '@/lib/billing'
import { type BillLine, type BillTab, linesInTab, usageBillId } from '@/lib/billing-lines'
import { downloadCsv } from '@/lib/csv'

type PastBillsCardProps = {
  lines: BillLine[]
  /** Paid app names by id, for "App · EMI & pay later". */
  appNames: Record<string, string>
}

const TABS: BillTab[] = ['all', 'paid', 'due', 'cancelled']

const TONE = {
  due: 'attention',
  paid: 'success',
  cancelled: 'neutral',
  carried: 'neutral',
  merged: 'info',
} as const

/**
 * Shopify's "Past bills": status tabs over one table of every bill (plan, per-order fees, paid
 * apps) with the date issued, bill number, bill type, payment status and amount. A due bill has
 * Pay, a paid one View (its GST invoice), a fee month its CSV of orders.
 */
export default function PastBillsCard({ lines, appNames }: PastBillsCardProps) {
  // Hooks
  const copy = useCopy(billingPageContent)
  const planCopy = useCopy(billingContent)
  const format = useFormat()
  const [tab, setTab] = useState<BillTab>('all')
  const [downloading, setDownloading] = useState<string | null>(null)

  // Helpers
  const typeOf = (line: BillLine) =>
    line.kind === 'plan' && line.plan
      ? copy.past.types.plan(planCopy.plans[line.plan].name)
      : line.kind === 'fees'
        ? copy.past.types.fees(
            format.pattern(`${line.subject}-15T00:00:00Z`, { month: 'short', year: 'numeric' }),
          )
        : copy.past.types.app(appNames[line.subject] ?? line.subject)

  // Event handlers
  const handleCsv = async (line: BillLine) => {
    const id = usageBillId(line)
    if (!id) return
    setDownloading(line.id)
    try {
      const file = await api.billing.usageBillCsv({ id })
      downloadCsv(file.filename, file.csv)
    } catch {
      toast.error(copy.past.csvFailed)
    } finally {
      setDownloading(null)
    }
  }

  // Early returns
  if (lines.length === 0) {
    return (
      <div className="rounded-lg surface-card p-4">
        <EmptyState
          variant="plain"
          size="sm"
          icon={ReceiptIcon}
          heading={copy.past.empty}
          body={copy.past.emptyBody}
        />
      </div>
    )
  }

  // Render logic
  const shown = linesInTab(lines, tab)
  const cols = copy.past.columns

  return (
    <div className="flex flex-col overflow-hidden rounded-lg surface-card">
      <Tabs value={tab} onValueChange={(v) => setTab(v as BillTab)} className="px-3 pt-3 pb-2">
        <TabsList aria-label={copy.past.tabsLabel}>
          {TABS.map((t) => (
            <TabsTrigger key={t} value={t}>
              {copy.past.tabs[t]}
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>
      {shown.length === 0 ? (
        <p className="border-t border-line px-4 py-6 text-center text-body text-muted-foreground">
          {copy.past.emptyTab}
        </p>
      ) : (
        <SimpleTable
          className="min-w-[44rem]"
          columns={[
            { key: 'date', label: cols.date },
            { key: 'number', label: cols.number },
            { key: 'type', label: cols.type },
            { key: 'status', label: cols.status },
            { key: 'amount', label: cols.amount, align: 'end' },
            { key: 'action', label: '' },
          ]}
        >
          {shown.map((line) => (
            <TableRow key={line.id}>
              <TableCell className="text-foreground">{format.date(line.issuedAt)}</TableCell>
              <TableCell className="text-muted-foreground tabular-nums">
                {line.number === null ? '' : `#${line.number}`}
              </TableCell>
              <TableCell className="text-foreground">{typeOf(line)}</TableCell>
              <TableCell>
                <StatusChip tone={TONE[line.status]} variant="outline">
                  {copy.past.states[line.status]}
                </StatusChip>
              </TableCell>
              <TableCell className="text-right text-ink-strong tabular-nums">
                {billAmount(line.amountPaise, format.intl)}
              </TableCell>
              <TableCell className="w-px text-right whitespace-nowrap">
                <div className="flex items-center justify-end gap-1">
                  {line.kind === 'fees' ? (
                    <Button
                      size="sm"
                      variant="ghost"
                      loading={downloading === line.id}
                      onClick={() => void handleCsv(line)}
                    >
                      <Download aria-hidden="true" />
                      {copy.past.csv}
                    </Button>
                  ) : null}
                  {line.url && (line.status === 'due' || line.status === 'paid') ? (
                    <Button
                      size="sm"
                      variant={line.status === 'due' ? 'default' : 'ghost'}
                      nativeButton={false}
                      render={<a href={line.url} target="_blank" rel="noopener noreferrer" />}
                    >
                      {line.status === 'due' ? copy.past.pay : copy.past.view}
                      <ExternalLink aria-hidden="true" />
                    </Button>
                  ) : null}
                </div>
              </TableCell>
            </TableRow>
          ))}
        </SimpleTable>
      )}
    </div>
  )
}
