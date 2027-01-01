'use client'

import { MoreHorizontal, Plus } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@commerce/ui/shadcn/dropdown-menu'
import { FieldError } from '@commerce/ui/shadcn/field'
import { useState } from 'react'
import ConfirmDialog from '@/components/layout/confirm-dialog'
import DataCard from '@/components/layout/data-card'
import Link from '@/components/layout/link'
import { productFormContent } from '@/data/product-form'
import { useCopy } from '@/hooks/use-copy'
import { routes } from '@/lib/routes'
import {
  type Facets,
  MAX_OPTIONS,
  type MediaItem,
  type OptionRow,
  stockOf,
  suggestSku,
  type VariantRow,
} from './form-state'
import { matrixIndexOf, planAddVariant, renameInVariant, renameValue } from './option-values'
import { generateSku } from './sku'
import VariantAddDialog from './variant-add-dialog'
import VariantBulkBar, { type VariantBulkPatch } from './variant-bulk-bar'
import { defaultGroupBy, matrixLines } from './variant-groups'
import VariantMatrix from './variant-matrix'
import VariantOptionList from './variant-option-list'
import { matrixOptions, reconcileVariants } from './variant-reconcile'
import VariantToolbar from './variant-toolbar'

type VariantsCardProps = {
  /** Null before the product's first save: no variant has its own page yet. */
  productId: string | null
  title: string
  options: OptionRow[]
  variants: VariantRow[]
  /** Gallery, so a variant can use its images. */
  media: MediaItem[]
  /** Option names and values the store's other products use, offered first. */
  facets?: Facets | undefined
  error?: string | undefined
  onOptions: (options: OptionRow[]) => void
  onVariant: (index: number, patch: Partial<VariantRow>) => void
  /** Removes these rows (bulk Delete); the options keep their values. */
  onRemoveVariants: (indexes: number[]) => void
  /** Adds a row for a combination of existing values that was deleted earlier. */
  onAddVariant: (optionValues: string[]) => void
  /** Files uploaded from a variant's images dialog join the product gallery. */
  onAddMedia: (items: MediaItem[]) => void
}

/** The product's Variants tab card in Shopify's layout (approved 29 Nov): stacked options edited
 *  inline and dragged to reorder, then "Group by", the Variant · Price · Available table and the
 *  stock total. "Add variant" and a ⋯ menu (Suggest SKUs) sit in the header. */
export default function VariantsCard({
  productId,
  title,
  options,
  variants,
  media,
  facets,
  error,
  onOptions,
  onVariant,
  onRemoveVariants,
  onAddVariant,
  onAddMedia,
}: VariantsCardProps) {
  // Hooks
  const { variants: copy, variantBulk: bulkCopy } = useCopy(productFormContent)
  const [selected, setSelected] = useState<number[]>([])
  /** Options change pending a "this drops stock" confirmation. */
  const [pending, setPending] = useState<OptionRow[] | null>(null)
  /** The option opened from its row. */
  const [editing, setEditing] = useState<number | null>(null)
  const [query, setQuery] = useState('')
  /** Option index to group by; `undefined` until the merchant picks, then the default applies. */
  const [groupChoice, setGroupChoice] = useState<number | null | undefined>(undefined)
  /** Group values opened to their variants. */
  const [openGroups, setOpenGroups] = useState<string[]>([])
  /** Bulk Delete waiting on its confirmation. */
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [adding, setAdding] = useState(false)

  // Helpers
  /** Applies an options edit, asking first when it would remove variants that still hold stock. */
  const propose = (next: OptionRow[]) => {
    if (stockOf(reconcileVariants(next, options, variants).dropped) > 0) {
      setPending(next)
      return
    }
    onOptions(next)
    setSelected([])
  }
  const setOption = (i: number, patch: Partial<OptionRow>) =>
    onOptions(options.map((o, j) => (j === i ? { ...o, ...patch } : o)))

  // Event handlers
  const handleAddOption = () => {
    onOptions([...options, { name: '', values: [] }])
    setEditing(options.length)
  }

  const handleRemoveOption = (i: number) => {
    propose(options.filter((_, j) => j !== i))
    setEditing(null)
    setGroupChoice(undefined)
    setOpenGroups([])
  }

  /** Dragged into a new order: the variants follow (reconcile matches them by option name). */
  const handleReorder = (next: OptionRow[]) => {
    propose(next)
    setEditing(null)
    setGroupChoice(undefined)
    setOpenGroups([])
  }

  const handleValues = (i: number, values: string[]) =>
    propose(options.map((o, j) => (j === i ? { ...o, values } : o)))

  /** Renames a value in place: the variants using it are renamed first, so they keep their rows. */
  const handleRename = (i: number, from: string, to: string) => {
    const option = options[i]
    const values = option ? renameValue(option.values, from, to) : null
    const position = matrixIndexOf(options, i)
    if (!values || position == null) return
    variants.forEach((v, index) => {
      const next = renameInVariant(v.optionValues, position, from, to)
      if (next !== v.optionValues) onVariant(index, { optionValues: next })
    })
    setOption(i, { values })
    setOpenGroups((now) => now.map((g) => (g === from ? to.trim() : g)))
  }

  const handleConfirmRemove = () => {
    if (pending) onOptions(pending)
    setPending(null)
    setSelected([])
  }

  const handleGroupBy = (next: number | null) => {
    setGroupChoice(next)
    setOpenGroups([])
  }

  const handleToggleGroup = (value: string) =>
    setOpenGroups((now) => (now.includes(value) ? now.filter((v) => v !== value) : [...now, value]))

  const handleBulkApply = ({ price, mrp, quantity, skuPrefix }: VariantBulkPatch) => {
    for (const index of selected) {
      const row = variants[index]
      if (!row) continue
      onVariant(index, {
        ...(price === undefined ? {} : { price }),
        ...(mrp === undefined ? {} : { mrp }),
        ...(quantity === undefined || !row.trackInventory || row.stock?.bundle ? {} : { quantity }),
        ...(skuPrefix === undefined ? {} : { sku: suggestSku(skuPrefix, row.optionValues) }),
      })
    }
  }

  const handleBulkDelete = () => {
    onRemoveVariants(selected)
    setSelected([])
    setConfirmDelete(false)
  }

  /** Fills missing SKUs: on the selected rows, or on every row from the ⋯ menu. */
  const handleAutoFillSku = (only?: number[]) => {
    const taken = variants.map((v) => v.sku)
    variants.forEach((v, i) => {
      if (only && !only.includes(i)) return
      if (v.sku.trim()) return
      const sku = generateSku(title, v.optionValues, taken)
      taken[i] = sku
      onVariant(i, { sku })
    })
  }

  /** New values join their options (building their rows); a deleted combination comes back. */
  const handleAddVariant = (picked: string[]) => {
    const built = matrixOptions(options)
    const plan = planAddVariant(built, variants, picked)
    setAdding(false)
    if (plan.exists) return
    if (plan.newValues) {
      onOptions(options.map((o) => plan.options[built.indexOf(o)] ?? o))
      return
    }
    onAddVariant(plan.combo)
  }

  // Render logic
  const hasOptions = options.length > 0
  const built = matrixOptions(options)
  const hasMatrix = built.length > 0
  const atMax = options.length >= MAX_OPTIONS
  const pendingDropped = pending ? reconcileVariants(pending, options, variants).dropped : []
  const waiting = options.some((o) => !o.values.some((v) => v.trim()))
  const storeOptions = facets?.options ?? []
  const picked =
    groupChoice === undefined ? defaultGroupBy(built.length, variants.length) : groupChoice
  const groupBy = picked != null && picked < built.length && built.length >= 2 ? picked : null
  const lines = matrixLines(variants, { query, groupBy, open: openGroups })
  const deletingAll = selected.length >= variants.length
  const selectedNames = selected
    .map((i) => variants[i])
    .filter((v): v is VariantRow => Boolean(v))
    .map((v) => v.optionValues.join(' / '))
  // Without options the one variant's page still holds its barcode, weight and metafields.
  const onlyId = !hasMatrix && variants.length === 1 ? variants[0]?.id : undefined
  const detailsHref = productId && onlyId ? routes.products.variant(productId, onlyId) : null
  const shownNames =
    selectedNames.length > 6
      ? `${selectedNames.slice(0, 6).join(', ')} +${selectedNames.length - 6}`
      : selectedNames.join(', ')

  return (
    <DataCard
      title={copy.heading}
      action={
        <>
          {detailsHref ? (
            <Button
              variant="ghost"
              size="sm"
              nativeButton={false}
              render={<Link href={detailsHref} />}
            >
              {copy.variantDetails}
            </Button>
          ) : null}
          {hasMatrix ? (
            <DropdownMenu>
              <DropdownMenuTrigger
                render={
                  <Button
                    type="button"
                    variant="outline"
                    size="icon-sm"
                    aria-label={copy.moreActions}
                  />
                }
              >
                <MoreHorizontal aria-hidden="true" />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="min-w-40">
                <DropdownMenuItem title={copy.autoFillSkuHelp} onClick={() => handleAutoFillSku()}>
                  {copy.autoFillSku}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          ) : null}
          {hasMatrix ? (
            <Button type="button" variant="outline" size="sm" onClick={() => setAdding(true)}>
              <Plus />
              {copy.addVariant}
            </Button>
          ) : null}
        </>
      }
      className="pb-0"
      bodyClassName="flex flex-col gap-4 pb-(--card-spacing)"
    >
      {hasOptions ? (
        <VariantOptionList
          options={options}
          editing={editing}
          storeOptions={storeOptions}
          onReorder={handleReorder}
          onEdit={setEditing}
          onName={(i, name) => setOption(i, { name })}
          onValues={handleValues}
          onRename={handleRename}
          onRemove={handleRemoveOption}
        />
      ) : null}
      {atMax ? (
        <span className="text-xs text-muted-foreground">{copy.maxOptions}</span>
      ) : (
        <Button
          type="button"
          variant="link"
          size="sm"
          className="self-start px-0"
          onClick={handleAddOption}
        >
          <Plus />
          {hasOptions ? copy.addAnother : copy.addOption}
        </Button>
      )}
      {waiting && !error ? (
        <p className="text-caption text-muted-foreground">{copy.needsValues}</p>
      ) : null}
      {error ? <FieldError>{error}</FieldError> : null}
      {variants.length > 30 ? (
        <p className="text-xs text-muted-foreground">{copy.tooMany(variants.length)}</p>
      ) : null}
      {hasMatrix ? (
        <VariantToolbar
          query={query}
          optionNames={built.map((o) => o.name)}
          groupBy={groupBy}
          onQuery={setQuery}
          onGroupBy={handleGroupBy}
        />
      ) : null}
      {hasMatrix && selected.length > 0 ? (
        <VariantBulkBar
          count={selected.length}
          onApply={handleBulkApply}
          onGenerateSkus={() => handleAutoFillSku(selected)}
          onDelete={() => setConfirmDelete(true)}
          onClear={() => setSelected([])}
        />
      ) : null}
      {hasMatrix ? (
        <VariantMatrix
          productId={productId}
          variants={variants}
          lines={lines}
          media={media}
          selected={selected}
          onSelectedChange={setSelected}
          onToggleGroup={handleToggleGroup}
          onVariant={onVariant}
          onAddMedia={onAddMedia}
        />
      ) : null}
      {hasMatrix ? (
        <VariantAddDialog
          open={adding}
          onOpenChange={setAdding}
          options={built}
          variants={variants}
          onAdd={handleAddVariant}
        />
      ) : null}
      <ConfirmDialog
        tone="destructive"
        open={pending !== null}
        onOpenChange={(open) => !open && setPending(null)}
        title={copy.confirmRemoveTitle}
        body={copy.confirmRemoveBody(pendingDropped.length, stockOf(pendingDropped))}
        confirmLabel={copy.confirmRemoveConfirm}
        cancelLabel={copy.confirmRemoveCancel}
        onConfirm={handleConfirmRemove}
      />
      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title={bulkCopy.deleteTitle(selected.length)}
        body={deletingAll ? bulkCopy.deleteAll : bulkCopy.deleteBody(shownNames)}
        confirmLabel={bulkCopy.deleteConfirm(selected.length)}
        cancelLabel={bulkCopy.deleteKeep}
        tone="destructive"
        confirmDisabled={deletingAll}
        onConfirm={handleBulkDelete}
      />
    </DataCard>
  )
}
