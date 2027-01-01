'use client'

import { ChevronDown, FolderOpen, Package, X } from '@commerce/ui/icons'
import { cn } from '@commerce/ui/lib/utils'
import { useEffect, useState } from 'react'
import Image from '@/components/layout/app-image'
import { customizeContent } from '@/data/customize'
import { useCopy } from '@/hooks/use-copy'
import { FIELD_CONTROL } from '@/lib/customize-field-styles'
import { searchLinkTargets } from '@/lib/customize-link-targets'
import type { LinkTarget } from '@/lib/customize-links'
import SelectResourceDialog from './select-resource-dialog'

type ProductHandleFieldProps = {
  /**
   * What it picks: a product (the default), a collection where empty means all products (the
   * Product grid) or a collection for a card (empty asks for one).
   */
  kind?: 'product' | 'collection' | 'collectionCard' | undefined
  id?: string | undefined
  value: string | undefined
  onChange: (handle: string) => void
  readOnly?: boolean | undefined
}

/** `/products/<handle>` or `/collections/<handle>` → `<handle>`. */
const handleOf = (target: LinkTarget) =>
  decodeURIComponent(target.href.replace(/^\/(products|collections)\//, ''))

/** The link picker's search a kind reads. */
const sourceOf = (kind: ProductHandleFieldProps['kind']) =>
  kind === 'collectionCard' || kind === 'collection' ? 'collection' : 'product'

/**
 * Picks one product for the Product card element (or one collection, `kind`): its name on a
 * button that opens the Select dialog (Figma 1307:12090), stored as its handle.
 */
export default function ProductHandleField({
  kind = 'product',
  id,
  value,
  onChange,
  readOnly,
}: ProductHandleFieldProps) {
  // Hooks
  const copy = useCopy(
    kind === 'product'
      ? customizeContent.productPicker
      : kind === 'collection'
        ? customizeContent.collectionPicker
        : customizeContent.collectionCardPicker,
  )
  const [open, setOpen] = useState(false)
  const [current, setCurrent] = useState<LinkTarget | null>(null)

  useEffect(() => {
    if (!value) return setCurrent(null)
    let active = true
    // Collections are searched by title, so look the handle up in the whole list.
    searchLinkTargets(sourceOf(kind), sourceOf(kind) === 'product' ? value : '')
      .then((rows) => active && setCurrent(rows.find((r) => handleOf(r) === value) ?? null))
      .catch(() => undefined)
    return () => {
      active = false
    }
  }, [value, kind])

  // Event handlers
  const handlePick = (target: LinkTarget) => {
    onChange(handleOf(target))
    setCurrent(target)
  }

  // Render logic
  const source = sourceOf(kind)
  const label = current?.title ?? value ?? ''
  const Icon = source === 'collection' ? FolderOpen : Package

  return (
    <div className="flex items-center gap-1">
      <button
        type="button"
        id={id}
        disabled={readOnly}
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
        className={cn(
          FIELD_CONTROL,
          'flex min-w-0 flex-1 items-center gap-2 border border-input bg-card text-left hover:border-border-strong focus-visible:ring-2 focus-visible:ring-ring/60 focus-visible:outline-none',
        )}
      >
        {current?.imageUrl ? (
          <span className="relative size-5 shrink-0 overflow-hidden rounded">
            <Image src={current.imageUrl} alt="" fill sizes="1.25rem" className="object-cover" />
          </span>
        ) : (
          <Icon aria-hidden weight="regular" className="size-3.5 shrink-0 text-muted-foreground" />
        )}
        <span className={cn('min-w-0 flex-1 truncate', !label && 'text-muted-foreground')}>
          {label || copy.placeholder}
        </span>
        <ChevronDown aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
      </button>
      {value && !readOnly ? (
        <button
          type="button"
          onClick={() => onChange('')}
          aria-label={copy.clear}
          title={copy.clear}
          className="flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/70 focus-visible:outline-none"
        >
          <X aria-hidden className="size-3.5" />
        </button>
      ) : null}
      <SelectResourceDialog
        open={open}
        kind={source}
        current={current?.href ?? null}
        onClose={() => setOpen(false)}
        onSelect={handlePick}
      />
    </div>
  )
}
