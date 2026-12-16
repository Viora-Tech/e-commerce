'use client'

import type { ResourceKind, ResourceOption } from '@/lib/customize-resource'
import PreviewResourceStrip from './preview-resource-strip'
import PreviewSearchStrip from './preview-search-strip'

type PreviewStripProps = {
  preview: { kind: ResourceKind | null; selected: ResourceOption | null }
  canvas: {
    /** The words the search page is previewed with; null on every other page. */
    term: string | null
    pickTerm: (term: string) => void
    pickResource: (option: ResourceOption) => void
  }
}

/**
 * The top of Layers: what the canvas shows the open template with, and "Change". Search words on
 * the search page; a product, collection, page or post on theirs; nothing on the other pages.
 */
export default function PreviewStrip({ preview, canvas }: PreviewStripProps) {
  // Render logic
  if (canvas.term !== null)
    return <PreviewSearchStrip value={canvas.term} onChange={canvas.pickTerm} />
  return preview.kind ? (
    <PreviewResourceStrip
      kind={preview.kind}
      value={preview.selected}
      onChange={canvas.pickResource}
    />
  ) : null
}
