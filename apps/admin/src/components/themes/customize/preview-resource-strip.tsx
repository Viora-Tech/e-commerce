'use client'

import { Pencil } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import { useState } from 'react'
import ProductThumb from '@/components/products/product-thumb'
import { customizeContent } from '@/data/customize'
import { useCopy } from '@/hooks/use-copy'
import {
  type ResourceKind,
  type ResourceOption,
  resourceHref,
  resourceOfTarget,
} from '@/lib/customize-resource'
import SelectResourceDialog from './select-resource-dialog'

type PreviewResourceStripProps = {
  /** What the open template is previewed with. */
  kind: ResourceKind
  value: ResourceOption | null
  onChange: (option: ResourceOption) => void
}

/**
 * The top of Layers on a product, collection, page or blog post template (Figma 1307:12004,
 * frame 84): what the
 * canvas shows the template with, and "Change", which opens the Select dialog. It only changes
 * the preview, never the store.
 */
export default function PreviewResourceStrip({ kind, value, onChange }: PreviewResourceStripProps) {
  // Hooks
  const copy = useCopy(customizeContent.resource)
  const [open, setOpen] = useState(false)

  // Render logic
  return (
    <div className="mx-2 mb-2 flex min-h-9 items-center gap-2 rounded-md bg-muted py-1 pr-1 pl-2">
      {kind === 'article' ? <Pencil aria-hidden className="size-4 shrink-0" /> : null}
      {kind === 'product' || kind === 'collection' ? (
        <ProductThumb url={value?.imageUrl ?? null} className="size-6 [&>img]:size-5" />
      ) : null}
      <span className="min-w-0 flex-1 truncate text-xs font-medium text-foreground">
        {value ? copy.previewing(value.title) : copy.empty}
      </span>
      <Button
        type="button"
        variant="ghost"
        size="xs"
        aria-label={copy.changeLabel[kind]}
        onClick={() => setOpen(true)}
        className="shrink-0"
      >
        {copy.change}
      </Button>
      <SelectResourceDialog
        open={open}
        kind={kind}
        liveOnly
        current={value ? resourceHref(kind, value) : null}
        onClose={() => setOpen(false)}
        onSelect={(target) => onChange(resourceOfTarget(target))}
      />
    </div>
  )
}
