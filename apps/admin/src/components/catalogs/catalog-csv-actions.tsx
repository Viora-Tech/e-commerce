'use client'

import { Button } from '@commerce/ui/shadcn/button'
import { type ChangeEvent, useRef, useState } from 'react'
import { toast } from 'sonner'
import { catalogsContent } from '@/data/catalogs'
import { useCopy } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'
import { downloadCsv, toCsv } from '@/lib/csv'
import { type FixedPriceDraft, majorText } from './catalog-form-state'

type CatalogCsvActionsProps = {
  catalogId: string
  catalogName: string
  /** The market currencies prices are set in; none (no market abroad) turns Import off. */
  currencies: string[]
  prices: FixedPriceDraft[]
  disabled: boolean
  onImported: (prices: FixedPriceDraft[]) => void
}

/** The file's columns, as `catalogPriceExport` and `matchCatalogPriceCsv` read them. */
const HEADERS = [
  'Handle',
  'Title',
  'Variant title',
  'Variant SKU',
  'Included',
  'Price',
  'Compare-at price',
  'Currency',
]

/** One price: a variant in a currency. */
const priceKey = (p: { variantId: string; currency: string }) => `${p.variantId}:${p.currency}`

/** A file name from the catalog's title: "gulf-range-prices.csv". */
const fileName = (name: string) =>
  `${
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'catalog'
  }-prices.csv`

/**
 * Shopify's Export and Import beside the catalog's Products heading. Export downloads every
 * variant with the catalog's saved fixed prices, a row per market currency; Import reads a file back into the form (the
 * prices are saved with Save, like typed ones).
 */
export default function CatalogCsvActions({
  catalogId,
  catalogName,
  currencies,
  prices,
  disabled,
  onImported,
}: CatalogCsvActionsProps) {
  // Hooks
  const { csv: copy } = useCopy(catalogsContent)
  const [busy, setBusy] = useState<'export' | 'import' | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)

  // Event handlers
  const handleExport = async () => {
    setBusy('export')
    try {
      const rows = await api.catalogs.exportPrices({ id: catalogId })
      downloadCsv(
        fileName(catalogName),
        toCsv(
          HEADERS,
          rows.map((r) => [
            r.handle,
            r.title,
            r.variantTitle === 'Default' ? '' : r.variantTitle,
            r.sku,
            r.included ? 'Yes' : 'No',
            r.amountMinor !== null && r.currency ? majorText(r.amountMinor, r.currency) : '',
            r.compareAtMinor !== null && r.currency ? majorText(r.compareAtMinor, r.currency) : '',
            r.currency ?? (currencies.length === 1 ? currencies[0] : ''),
          ]),
        ),
      )
    } catch (err) {
      toast.error(errorText(err, copy.exportFailed))
    } finally {
      setBusy(null)
    }
  }

  const handleFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file || currencies.length === 0) return
    setBusy('import')
    try {
      const got = await api.catalogs.matchPriceCsv({
        id: catalogId,
        csv: await file.text(),
        currencies,
      })
      const touched = new Set([...got.cleared, ...got.prices].map(priceKey))
      onImported([
        ...prices.filter((p) => !touched.has(priceKey(p))),
        ...got.prices.map(
          (p): FixedPriceDraft => ({
            variantId: p.variantId,
            currency: p.currency,
            amount: majorText(p.amountMinor, p.currency),
            compareAt: p.compareAtMinor === null ? '' : majorText(p.compareAtMinor, p.currency),
            item: { id: p.variantId, title: p.label },
          }),
        ),
      ])
      const skipped = got.problems.slice(0, 3).map((p) => copy.problem(p.line, p.message))
      if (got.problems.length > 0) {
        toast.warning(copy.imported(got.prices.length, got.cleared.length), {
          description: [copy.skipped(got.problems.length), ...skipped].join('\n'),
        })
      } else toast.success(copy.imported(got.prices.length, got.cleared.length))
    } catch (err) {
      toast.error(errorText(err, copy.importFailed))
    } finally {
      setBusy(null)
    }
  }

  // Render logic
  return (
    <div className="flex items-center gap-2">
      <Button
        variant="outline"
        size="sm"
        loading={busy === 'export'}
        disabled={busy !== null}
        onClick={handleExport}
      >
        {copy.export}
      </Button>
      <Button
        variant="outline"
        size="sm"
        loading={busy === 'import'}
        disabled={busy !== null || disabled || currencies.length === 0}
        title={currencies.length > 0 ? undefined : copy.needsMarket}
        onClick={() => fileRef.current?.click()}
      >
        {copy.import}
      </Button>
      <input
        ref={fileRef}
        type="file"
        accept=".csv,text/csv"
        className="hidden"
        aria-hidden="true"
        tabIndex={-1}
        onChange={handleFile}
      />
    </div>
  )
}
