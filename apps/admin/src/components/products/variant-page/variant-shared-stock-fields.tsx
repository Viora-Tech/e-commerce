'use client'

import { variantTitle } from '@commerce/core/catalog'
import { Button } from '@commerce/ui/shadcn/button'
import { Field, FieldDescription, FieldLabel } from '@commerce/ui/shadcn/field'
import { Input } from '@commerce/ui/shadcn/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@commerce/ui/shadcn/select'
import { useState } from 'react'
import { toast } from 'sonner'
import { sharedStockContent } from '@/data/shared-stock'
import { useCopy, useFormat } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'

export type SharedStockLink = { sourceVariantId: string | null; multiplier: number | null }

type VariantSharedStockFieldsProps = {
  variantId: string
  /** Every variant of the product as the page holds it (unsaved ones have no id yet). */
  variants: { id?: string | undefined; optionValues: string[] }[]
  /** Saved links by variant id. */
  links: Record<string, SharedStockLink>
  /** The link was saved; `available` is what the variant can sell now. */
  onSaved: (variantId: string, link: SharedStockLink, available: number) => void
}

/** The Select's value for "its own stock" (Base UI treats an empty value as no pick). */
const OWN = 'own'

/**
 * The variant page's Shared stock card: "Takes stock from [Speed / 20] × [2] pieces". Saved on
 * its own button (`products.setStockSource`), not with the page's save bar, because it moves stock.
 */
export default function VariantSharedStockFields({
  variantId,
  variants,
  links,
  onSaved,
}: VariantSharedStockFieldsProps) {
  // Hooks
  const copy = useCopy(sharedStockContent)
  const fmt = useFormat()
  const [source, setSource] = useState(links[variantId]?.sourceVariantId ?? OWN)
  const [multiplier, setMultiplier] = useState(String(links[variantId]?.multiplier ?? 1))
  const [busy, setBusy] = useState(false)

  // Event handlers
  const handleSave = async () => {
    const linked = source !== OWN
    const pieces = Number(multiplier)
    if (linked && !(Number.isInteger(pieces) && pieces >= 1)) {
      toast.error(copy.badMultiplier)
      return
    }
    setBusy(true)
    try {
      const result = await api.products.setStockSource({
        variantId,
        sourceVariantId: linked ? source : null,
        multiplier: linked ? pieces : 1,
      })
      onSaved(
        variantId,
        { sourceVariantId: result.sourceVariantId, multiplier: result.multiplier },
        result.available,
      )
      toast.success(copy.saved)
    } catch (err) {
      toast.error(err instanceof Error && err.message ? err.message : copy.failed)
    } finally {
      setBusy(false)
    }
  }

  // Early returns
  const linkedHere = variants.filter((v) => v.id && links[v.id]?.sourceVariantId === variantId)
  if (linkedHere.length > 0) {
    return (
      <p className="text-muted-foreground text-sm">
        {copy.isSource(fmt.number(linkedHere.length))}
      </p>
    )
  }

  // Render logic
  const saved = links[variantId] ?? { sourceVariantId: null, multiplier: null }
  /* One level only: a variant that takes stock from another cannot be picked as a source. */
  const choices = variants.flatMap((v) =>
    v.id && v.id !== variantId && !links[v.id]?.sourceVariantId
      ? [{ id: v.id, title: variantTitle(v.optionValues) || '-' }]
      : [],
  )
  const linked = source !== OWN
  const changed =
    source !== (saved.sourceVariantId ?? OWN) ||
    (linked && multiplier !== String(saved.multiplier ?? 1))
  const items = {
    [OWN]: copy.own,
    ...Object.fromEntries(choices.map((c) => [c.id, c.title])),
  }
  const sourceTitle = choices.find((c) => c.id === source)?.title ?? ''
  return (
    <div className="flex flex-col gap-4">
      <p className="text-muted-foreground text-sm">{copy.help}</p>
      <div className="flex flex-wrap items-end gap-4">
        <Field className="min-w-0 flex-1 md:max-w-[16rem]">
          <FieldLabel htmlFor="variant-stock-source">{copy.source}</FieldLabel>
          <Select items={items} value={source} onValueChange={(next) => setSource(String(next))}>
            <SelectTrigger id="variant-stock-source" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={OWN}>{copy.own}</SelectItem>
              {choices.map((c) => (
                <SelectItem key={c.id} value={c.id}>
                  {c.title}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        {linked ? (
          <Field className="w-full md:w-[10rem]">
            <FieldLabel htmlFor="variant-stock-multiplier">{copy.multiplier}</FieldLabel>
            <Input
              size="kit"
              id="variant-stock-multiplier"
              value={multiplier}
              onChange={(e) => setMultiplier(e.target.value.replace(/\D/g, ''))}
              inputMode="numeric"
              autoComplete="off"
            />
          </Field>
        ) : null}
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
      {linked && sourceTitle ? (
        <FieldDescription>{copy.multiplierHelp(sourceTitle)}</FieldDescription>
      ) : null}
      {choices.length === 0 ? <FieldDescription>{copy.noOptions}</FieldDescription> : null}
    </div>
  )
}
