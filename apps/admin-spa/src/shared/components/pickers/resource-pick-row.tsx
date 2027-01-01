'use client'

import { ChevronRight } from '@commerce/ui/icons'
import { cn } from '@commerce/ui/lib/utils'
import { Checkbox } from '@commerce/ui/shadcn/checkbox'
import { useState } from 'react'
import ProductThumb from '@/components/products/product-thumb'
import { resourcePickerContent } from '@/data/resource-picker'
import { useCopy } from '@/hooks/use-copy'
import type { PickItem } from './resource-pick-types'

type ResourcePickRowProps = {
  item: PickItem
  checked: boolean
  /** The variants ticked when only some are (the product's box shows a dash); else undefined. */
  partial?: readonly string[] | undefined
  onToggle: (item: PickItem, on: boolean) => void
  /** Rows with more than one variant expand to tick single variants. */
  onToggleVariant?: ((item: PickItem, variantId: string, on: boolean) => void) | undefined
}

/**
 * One tickable row in the Browse picker: checkbox, thumbnail, title and sub-line, meta. A
 * product with more than one variant (and a dialog that picks variants) has a › that opens its
 * variants, each with its own tick, like Shopify's product picker.
 */
export default function ResourcePickRow({
  item,
  checked,
  partial,
  onToggle,
  onToggleVariant,
}: ResourcePickRowProps) {
  // Hooks
  const copy = useCopy(resourcePickerContent)
  const [open, setOpen] = useState(false)

  // Render logic
  const id = `pick-${item.id}`
  const thumb = item.thumb ?? 'image'
  const variants = item.variants ?? []
  const expandable = Boolean(onToggleVariant) && variants.length > 1
  const some = checked && partial !== undefined
  const whole = checked && !some
  const subtitle = expandable
    ? [item.subtitle, copy.variantCount(variants.length)].filter(Boolean).join(' · ')
    : item.subtitle

  return (
    <li>
      <div
        className={cn(
          'flex min-h-12 items-center gap-2 pr-2 transition-[background-color] hover:bg-muted',
          checked && 'bg-primary-soft',
        )}
      >
        <label
          htmlFor={id}
          className="flex min-w-0 flex-1 cursor-pointer items-center gap-3 py-2 pl-4"
        >
          <Checkbox
            id={id}
            checked={whole}
            indeterminate={some}
            onCheckedChange={(v) => onToggle(item, some ? true : Boolean(v))}
          />
          {thumb === 'image' ? <ProductThumb url={item.imageUrl ?? null} /> : null}
          {thumb === 'initial' ? (
            <span
              aria-hidden="true"
              className="flex size-8 shrink-0 items-center justify-center rounded-full bg-muted text-caption font-medium text-foreground uppercase"
            >
              {item.title.trim().charAt(0) || '?'}
            </span>
          ) : null}
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="truncate text-body-strong">{item.title}</span>
            {subtitle ? (
              <span className="truncate text-caption text-muted-foreground">{subtitle}</span>
            ) : null}
          </span>
          {item.meta ? (
            <span className="shrink-0 text-caption text-muted-foreground tabular-nums">
              {item.meta}
            </span>
          ) : null}
        </label>
        {expandable ? (
          <button
            type="button"
            aria-label={open ? copy.collapse : copy.expand}
            aria-expanded={open}
            onClick={() => setOpen((v) => !v)}
            className="flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <ChevronRight
              className={cn('size-4 transition-transform duration-150', open && 'rotate-90')}
              aria-hidden
            />
          </button>
        ) : (
          <span className="size-6 shrink-0" />
        )}
      </div>
      {expandable && open ? (
        <ul className="bg-muted/30">
          {variants.map((v) => {
            const variantId = `pick-${item.id}-${v.id}`
            const on = whole || (some && (partial ?? []).includes(v.id))
            return (
              <li key={v.id}>
                <label
                  htmlFor={variantId}
                  className={cn(
                    'flex min-h-10 cursor-pointer items-center gap-3 border-line border-t py-2 pr-10 pl-14 text-caption transition-[background-color] hover:bg-muted',
                    on && 'bg-primary-soft',
                  )}
                >
                  <Checkbox
                    id={variantId}
                    checked={on}
                    onCheckedChange={(next) => onToggleVariant?.(item, v.id, Boolean(next))}
                  />
                  <span className="min-w-0 flex-1 truncate text-foreground">{v.title}</span>
                  {v.meta ? (
                    <span className="shrink-0 text-muted-foreground tabular-nums">{v.meta}</span>
                  ) : null}
                </label>
              </li>
            )
          })}
        </ul>
      ) : null}
    </li>
  )
}
