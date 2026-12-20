'use client'

import { variantTitle } from '@commerce/core/catalog'
import { cn } from '@commerce/ui/lib/utils'
import { Checkbox } from '@commerce/ui/shadcn/checkbox'
import { Table, TableBody, TableHead, TableHeader, TableRow } from '@commerce/ui/shadcn/table'
import EmptyState from '@/components/layout/empty-state'
import { productFormContent } from '@/data/product-form'
import { useCopy, useFormat } from '@/hooks/use-copy'
import { routes } from '@/lib/routes'
import { bestMargin } from '@/lib/variant-margin'
import { availableIn, type MediaItem, type VariantRow } from './form-state'
import VariantGroupRow from './variant-group-row'
import { groupMediaIds, type MatrixLine, sharedPrice, shownIndexes } from './variant-groups'
import VariantMatrixRow from './variant-matrix-row'

type VariantMatrixProps = {
  /** Null before the product's first save: no variant has a page yet. */
  productId: string | null
  variants: VariantRow[]
  /** What to draw: variant rows, flat or under group rows (`matrixLines`). */
  lines: MatrixLine[]
  media: MediaItem[]
  selected: number[]
  onSelectedChange: (next: number[]) => void
  onToggleGroup: (value: string) => void
  onVariant: (index: number, patch: Partial<VariantRow>) => void
  /** Files uploaded from a variant's images dialog join the product gallery. */
  onAddMedia: (items: MediaItem[]) => void
}

/** Same grid as ResourceTable: white 40px header on a hairline, rows on lighter hairlines. */
const HEAD =
  'h-10 border-b border-border bg-muted px-3 text-table-head text-muted-foreground first:pl-5 last:pr-5'

const rowKey = (v: VariantRow | undefined, index: number) =>
  v?.id ?? (v ? variantTitle(v.optionValues) : `row-${index}`)

/**
 * One row per option combination (Shopify layout: Variant, Price, Available), price and stock
 * edited in place, optionally under one row per value of a grouped option whose price box sets
 * the whole group. Rows are selectable for bulk edits; a row's name opens the variant's own page
 * (Products › product › variant) for MRP, SKU and the rest. The footer totals the stock.
 */
export default function VariantMatrix({
  productId,
  variants,
  lines,
  media,
  selected,
  onSelectedChange,
  onToggleGroup,
  onVariant,
  onAddMedia,
}: VariantMatrixProps) {
  // Hooks
  const {
    variants: { columns: copy, footer, ...variantsCopy },
    variantBulk: bulkCopy,
  } = useCopy(productFormContent)
  const fmt = useFormat()

  // Event handlers
  const handleGroupPrice = (indexes: number[], price: string) => {
    for (const i of indexes) onVariant(i, { price })
  }

  const handleSelectMany = (indexes: number[], checked: boolean) => {
    const rest = selected.filter((i) => !indexes.includes(i))
    onSelectedChange(checked ? [...rest, ...indexes] : rest)
  }

  // Render logic
  const shown = shownIndexes(lines)
  const allSelected = shown.length > 0 && shown.every((i) => selected.includes(i))
  const best = bestMargin(variants)

  return (
    <div className="overflow-x-auto rounded-lg border border-border">
      <Table className="min-w-[36rem] border-separate border-spacing-0">
        <TableHeader className="[&_tr]:border-0">
          <TableRow className="hover:bg-transparent">
            <TableHead className={cn(HEAD, 'w-10')}>
              <Checkbox
                aria-label={bulkCopy.selectAll}
                checked={allSelected}
                onCheckedChange={(v) => handleSelectMany(shown, Boolean(v))}
              />
            </TableHead>
            <TableHead className={HEAD}>{copy.variant}</TableHead>
            <TableHead className={cn(HEAD, 'w-44')}>{copy.price}</TableHead>
            <TableHead className={cn(HEAD, 'w-32')}>{copy.available}</TableHead>
            <TableHead className={cn(HEAD, 'w-14')}>
              <span className="sr-only">{variantsCopy.edit}</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {lines.map((line) => {
            if (line.kind === 'group') {
              return (
                <VariantGroupRow
                  key={`group-${line.group.value}`}
                  group={line.group}
                  open={line.open}
                  selectedCount={line.group.indexes.filter((i) => selected.includes(i)).length}
                  price={sharedPrice(variants, line.group.indexes)}
                  mediaIds={groupMediaIds(variants, line.group.indexes)}
                  media={media}
                  onToggle={() => onToggleGroup(line.group.value)}
                  onSelect={(checked) => handleSelectMany(line.group.indexes, checked)}
                  onPrice={(price) => handleGroupPrice(line.group.indexes, price)}
                />
              )
            }
            const v = variants[line.index]
            if (!v) return null
            return (
              <VariantMatrixRow
                key={rowKey(v, line.index)}
                variant={v}
                media={media}
                nested={line.nested}
                selected={selected.includes(line.index)}
                onSelect={(checked) => handleSelectMany([line.index], checked)}
                onChange={(patch) => onVariant(line.index, patch)}
                href={productId && v.id ? routes.products.variant(productId, v.id) : null}
                onAddMedia={onAddMedia}
              />
            )
          })}
        </TableBody>
      </Table>
      {lines.length === 0 ? (
        <EmptyState variant="plain" size="sm" className="px-5" body={variantsCopy.noMatches} />
      ) : null}
      <div className="flex flex-wrap items-center justify-between gap-2 px-5 py-3 text-caption text-muted-foreground">
        <span>{footer.totalAt(footer.allLocations, availableIn(variants))}</span>
        {best ? (
          <span>
            {footer.marginOn(
              `${best.profit.pct}%`,
              fmt.money(best.profit.profitPaise),
              variantTitle(best.variant.optionValues),
            )}
          </span>
        ) : null}
      </div>
    </div>
  )
}
