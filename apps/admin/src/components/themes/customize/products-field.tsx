'use client'

import { Plus, X } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import { SortableList } from '@commerce/ui/sortable'
import { useEffect, useState } from 'react'
import ProductThumb from '@/components/products/product-thumb'
import { sectionSortLabels } from '@/data/customize'
import { blockPanelsContent } from '@/data/customize-block-panels'
import { useCopy } from '@/hooks/use-copy'
import { parseHandles } from '@/lib/customize-block-panels'
import { findLinkTarget } from '@/lib/customize-link-targets'
import { type LinkTarget, productHref } from '@/lib/customize-links'
import FieldFrame from './field-frame'
import SelectResourceDialog from './select-resource-dialog'

type ProductsFieldProps = {
  label: string
  /** Product handles with commas between, in the order they show. */
  value: string
  onChange: (value: string) => void
}

const handleOf = (target: LinkTarget) =>
  decodeURIComponent(target.href.replace(/^\/products\//, ''))

/**
 * Products picked by hand (frame 99): a row each to drag into order or remove, and "Add product",
 * which opens the same Select dialog as every product setting.
 */
export default function ProductsField({ label, value, onChange }: ProductsFieldProps) {
  // Hooks
  const copy = useCopy(blockPanelsContent.products)
  const sortLabels = useCopy(sectionSortLabels)
  const [picking, setPicking] = useState(false)
  const [known, setKnown] = useState<Record<string, LinkTarget | null>>({})
  useEffect(() => {
    let active = true
    for (const handle of parseHandles(value)) {
      findLinkTarget('product', handle, productHref(handle)).then(
        (found) => active && setKnown((all) => ({ ...all, [handle]: found })),
        () => undefined,
      )
    }
    return () => {
      active = false
    }
  }, [value])

  // Event handlers
  const handleAdd = (target: LinkTarget) => {
    const handle = handleOf(target)
    setPicking(false)
    setKnown((all) => ({ ...all, [handle]: target }))
    if (!handles.includes(handle)) onChange([...handles, handle].join(','))
  }

  // Render logic
  const handles = [...new Set(parseHandles(value))]
  const rows = handles.map((handle) => ({
    id: handle,
    title: known[handle]?.title ?? handle,
    imageUrl: known[handle]?.imageUrl ?? null,
  }))
  return (
    <FieldFrame label={label}>
      <div className="flex flex-col gap-2">
        {rows.length > 0 ? (
          <div className="rounded-lg border border-border p-1">
            <SortableList
              items={rows}
              onReorder={(next) => onChange(next.map((r) => r.id).join(','))}
              getTitle={(row) => row.title}
              labels={sortLabels}
              renderItem={(row, { handle }) => (
                <div className="flex items-center gap-2 py-0.5 pr-1 text-caption">
                  {handle}
                  <ProductThumb url={row.imageUrl} />
                  <span className="min-w-0 flex-1 truncate">{row.title}</span>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-xs"
                    aria-label={copy.remove(row.title)}
                    title={copy.remove(row.title)}
                    onClick={() => onChange(handles.filter((h) => h !== row.id).join(','))}
                  >
                    <X aria-hidden />
                  </Button>
                </div>
              )}
            />
          </div>
        ) : null}
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="w-fit"
          onClick={() => setPicking(true)}
        >
          <Plus aria-hidden />
          {copy.add}
        </Button>
        <SelectResourceDialog
          open={picking}
          kind="product"
          current={null}
          onClose={() => setPicking(false)}
          onSelect={handleAdd}
        />
      </div>
    </FieldFrame>
  )
}
