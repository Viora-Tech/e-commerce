'use client'

import { cn } from '@commerce/ui/lib/utils'
import { productFormContent } from '@/data/product-form'
import { useCopy, useFormat } from '@/hooks/use-copy'
import { onHandOf, type VariantRow } from './form-state'

type StockHeldNoteProps = {
  variant: VariantRow
  className?: string | undefined
}

/**
 * Why Available is lower than the shelf: "On hand 10 · 5 held by orders", with the count as
 * typed. Nothing while no order holds a unit, or when stock is not counted.
 */
export default function StockHeldNote({ variant, className }: StockHeldNoteProps) {
  // Hooks
  const { inventory: copy } = useCopy(productFormContent)
  const fmt = useFormat()

  // Render logic
  const held = variant.stock?.held ?? 0
  if (!variant.trackInventory || variant.stock?.bundle || held <= 0) return null

  return (
    <p className={cn('text-caption text-muted-foreground tabular-nums', className)}>
      {copy.heldLine(fmt.number(onHandOf(variant)), fmt.number(held))}
    </p>
  )
}
