'use client'

import { Plus, Trash2 } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import { FieldDescription } from '@commerce/ui/shadcn/field'
import { Input } from '@commerce/ui/shadcn/input'
import { useState } from 'react'
import { toast } from 'sonner'
import VariantPicker, { type VariantHit, variantLabel } from '@/components/inventory/variant-picker'
import Link from '@/components/layout/link'
import { madeFromContent } from '@/data/made-from-items'
import { useCopy, useFormat } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'
import { routes } from '@/lib/routes'
import type { LoadedProduct } from '../form-state'

type LoadedVariant = LoadedProduct['variants'][number]
/** A saved item; `variantId` is null when that variant was deleted. */
export type MadeFromItem = Pick<
  LoadedVariant['components'][number],
  'variantId' | 'quantity' | 'label'
>
type UsedIn = LoadedVariant['usedIn']

type VariantMadeFromFieldsProps = {
  variantId: string
  /** What the variant is made from, as saved. */
  components: MadeFromItem[]
  /** Bundles made from this variant (any product). */
  usedIn: UsedIn
  /** What it can sell now (its mirrored count). */
  available: number
  /** The items were saved; `available` is what the variant can sell now. */
  onSaved: (variantId: string, components: MadeFromItem[], available: number) => void
}

type Row = { variantId: string | null; label: string; quantity: string }

const ITEMS_MAX = 20
const QUANTITY_MAX = 10_000

const rowsOf = (items: MadeFromItem[]): Row[] =>
  items.map((c) => ({ variantId: c.variantId, label: c.label, quantity: String(c.quantity) }))

/** The rows as the server takes them; deleted items drop out. */
const recipeOf = (rows: Row[]) =>
  rows.flatMap((r) =>
    r.variantId ? [{ variantId: r.variantId, quantity: Number(r.quantity) }] : [],
  )

/**
 * The variant page's Made from other items card: item rows (searchable across every product),
 * a quantity each, Add item and Save. Saved on its own button (`products.setComponents`), not
 * with the page's save bar, because it moves stock. A variant other bundles use shows where.
 */
export default function VariantMadeFromFields({
  variantId,
  components,
  usedIn,
  available,
  onSaved,
}: VariantMadeFromFieldsProps) {
  // Hooks
  const copy = useCopy(madeFromContent)
  const fmt = useFormat()
  const [rows, setRows] = useState<Row[]>(() => rowsOf(components))
  const [adding, setAdding] = useState(false)
  const [busy, setBusy] = useState(false)

  // Event handlers
  const handlePick = (hit: VariantHit) => {
    setRows((all) => [
      ...all,
      { variantId: hit.variantId, label: variantLabel(hit), quantity: '1' },
    ])
    setAdding(false)
  }

  const handleQuantity = (index: number, quantity: string) =>
    setRows((all) =>
      all.map((r, i) => (i === index ? { ...r, quantity: quantity.replace(/\D/g, '') } : r)),
    )

  const handleRemove = (index: number) => setRows((all) => all.filter((_, i) => i !== index))

  const handleSave = async () => {
    const recipe = recipeOf(rows)
    if (recipe.length > ITEMS_MAX) {
      toast.error(copy.tooMany)
      return
    }
    if (
      recipe.some(
        (c) => !Number.isInteger(c.quantity) || c.quantity < 1 || c.quantity > QUANTITY_MAX,
      )
    ) {
      toast.error(copy.badQuantity)
      return
    }
    setBusy(true)
    try {
      const result = await api.products.setComponents({ variantId, components: recipe })
      const saved = rows.flatMap((r) =>
        r.variantId
          ? [{ variantId: r.variantId, label: r.label, quantity: Number(r.quantity) }]
          : [],
      )
      setRows(rowsOf(saved))
      onSaved(variantId, saved, result.available)
      toast.success(copy.saved)
    } catch (err) {
      toast.error(err instanceof Error && err.message ? err.message : copy.failed)
    } finally {
      setBusy(false)
    }
  }

  // Early returns
  if (usedIn.length > 0) {
    return (
      <div className="flex flex-col gap-2">
        <p className="text-body">
          {copy.usedIn}
          {usedIn.map((u, i) => (
            <span key={u.variantId}>
              {i > 0 ? ', ' : ' '}
              <Link
                className="underline underline-offset-4"
                href={routes.products.variant(u.productId, u.variantId)}
              >
                {copy.item(u.label, fmt.number(u.quantity))}
              </Link>
            </span>
          ))}
        </p>
        <FieldDescription>{copy.usedInHelp}</FieldDescription>
      </div>
    )
  }

  // Render logic
  const changed =
    JSON.stringify(recipeOf(rows)) !== JSON.stringify(recipeOf(rowsOf(components))) ||
    rows.length !== components.length
  const pickedIds = [variantId, ...rows.flatMap((r) => (r.variantId ? [r.variantId] : []))]
  return (
    <div className="flex flex-col gap-4">
      <p className="text-muted-foreground text-body">{copy.help}</p>
      {rows.length === 0 ? (
        <p className="text-body">{copy.empty}</p>
      ) : (
        <ul className="flex flex-col rounded-md border border-line">
          {rows.map((row, i) => (
            <li
              key={row.variantId ?? `missing-${i}`}
              className="flex items-center gap-3 border-line border-b px-3 py-2 last:border-b-0"
            >
              <span
                className={
                  row.variantId
                    ? 'min-w-0 flex-1 truncate text-body'
                    : 'min-w-0 flex-1 truncate text-destructive text-body'
                }
              >
                {row.variantId ? row.label : copy.missing}
              </span>
              <Input
                size="kit"
                aria-label={copy.quantity}
                value={row.quantity}
                inputMode="numeric"
                autoComplete="off"
                disabled={!row.variantId}
                className="w-20 text-right tabular-nums"
                onChange={(e) => handleQuantity(i, e.target.value)}
              />
              <Button
                type="button"
                variant="outline"
                size="icon"
                aria-label={copy.remove}
                title={copy.remove}
                onClick={() => handleRemove(i)}
              >
                <Trash2 aria-hidden="true" />
              </Button>
            </li>
          ))}
        </ul>
      )}
      {adding ? (
        <VariantPicker placeholder={copy.search} pickedIds={pickedIds} onPick={handlePick} />
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          variant="outline"
          className="h-9"
          disabled={adding || rows.length >= ITEMS_MAX}
          onClick={() => setAdding(true)}
        >
          <Plus aria-hidden="true" />
          {copy.addItem}
        </Button>
        <Button
          type="button"
          variant="outline"
          className="h-9"
          disabled={!changed || busy}
          onClick={() => void handleSave()}
        >
          {copy.save}
        </Button>
      </div>
      {components.length > 0 ? (
        <FieldDescription>{copy.canSell(fmt.number(available))}</FieldDescription>
      ) : null}
    </div>
  )
}
