'use client'

import { Field, FieldLabel } from '@commerce/ui/shadcn/field'
import { RadioGroup, RadioGroupItem } from '@commerce/ui/shadcn/radio-group'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import FormDialog from '@/components/layout/form-dialog'
import { giftCardExportContent, giftCardsContent } from '@/data/gift-cards'
import { useCopy } from '@/hooks/use-copy'
import type { api } from '@/lib/api-client'
import { downloadCsv, toCsv } from '@/lib/csv'
import { formatPaise } from '@/lib/money'

type ListResult = Awaited<ReturnType<typeof api.giftCards.list>>
type Row = ListResult['rows'][number]

type ExportGiftCardsDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** The rows on screen now. */
  pageRows: Row[]
  /** How many cards match the current search, view and filters. */
  matching: number
  /** True when a search, view or filter narrows the list. */
  narrowed: boolean
  /** Reads one page of cards; `all` drops the search, view and filters. */
  fetchPage: (page: number, perPage: number, all: boolean) => Promise<ListResult>
}

type Scope = 'page' | 'all' | 'matching'
type Format = 'excel' | 'plain'

/** The API's largest page; an export reads page after page of this size. */
const PER_PAGE = 100

const stamp = () => new Date().toISOString().slice(0, 10)

/** Shopify's "Export gift cards": which cards, then which kind of CSV. Built in the browser. */
export default function ExportGiftCardsDialog({
  open,
  onOpenChange,
  pageRows,
  matching,
  narrowed,
  fetchPage,
}: ExportGiftCardsDialogProps) {
  // Hooks
  const copy = useCopy(giftCardExportContent)
  const list = useCopy(giftCardsContent)
  const [scope, setScope] = useState<Scope>('page')
  const [format, setFormat] = useState<Format>('excel')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (open) setScope('page')
  }, [open])

  // Helpers
  const readAll = async (all: boolean) => {
    const rows: Row[] = []
    for (let page = 1; ; page++) {
      const r = await fetchPage(page, PER_PAGE, all)
      rows.push(...r.rows)
      if (r.rows.length < PER_PAGE || rows.length >= r.total) return rows
    }
  }

  const line = (g: Row) => [
    g.lastCharacters,
    list.state[g.state],
    g.customerName,
    g.customerEmail,
    g.recipientName,
    g.recipientEmail,
    new Date(g.createdAt).toISOString(),
    g.expiresOn ?? '',
    formatPaise(g.balancePaise),
    formatPaise(g.initialValuePaise),
    g.source === 'purchase' ? list.source.purchase(g.orderNumber) : list.source.manual,
  ]

  // Event handlers
  const handleSubmit = async () => {
    setBusy(true)
    try {
      const rows = scope === 'page' ? pageRows : await readAll(scope === 'all')
      const csv = toCsv([...copy.headers], rows.map(line))
      downloadCsv(`${copy.file}-${stamp()}.csv`, csv, { bom: format === 'excel' })
      onOpenChange(false)
    } catch {
      toast.error(copy.failed)
    } finally {
      setBusy(false)
    }
  }

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={copy.title}
      submitLabel={copy.submit}
      cancelLabel={copy.cancel}
      busy={busy}
      onSubmit={handleSubmit}
    >
      <div className="flex flex-col gap-5">
        <Field>
          <FieldLabel>{copy.scope}</FieldLabel>
          <RadioGroup value={scope} onValueChange={(v) => setScope(v as Scope)}>
            <label htmlFor="gc-export-page" className="flex items-center gap-2 text-body">
              <RadioGroupItem id="gc-export-page" value="page" />
              {copy.page}
            </label>
            <label htmlFor="gc-export-all" className="flex items-center gap-2 text-body">
              <RadioGroupItem id="gc-export-all" value="all" />
              {copy.all}
            </label>
            <label
              htmlFor="gc-export-matching"
              className="flex items-center gap-2 text-body has-disabled:text-muted-foreground"
            >
              <RadioGroupItem id="gc-export-matching" value="matching" disabled={!narrowed} />
              {copy.matching(matching)}
            </label>
          </RadioGroup>
        </Field>
        <Field>
          <FieldLabel>{copy.format}</FieldLabel>
          <RadioGroup value={format} onValueChange={(v) => setFormat(v as Format)}>
            <label htmlFor="gc-export-excel" className="flex items-center gap-2 text-body">
              <RadioGroupItem id="gc-export-excel" value="excel" />
              {copy.excel}
            </label>
            <label htmlFor="gc-export-plain" className="flex items-center gap-2 text-body">
              <RadioGroupItem id="gc-export-plain" value="plain" />
              {copy.plain}
            </label>
          </RadioGroup>
        </Field>
      </div>
    </FormDialog>
  )
}
