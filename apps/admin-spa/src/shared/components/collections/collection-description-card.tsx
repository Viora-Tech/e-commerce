'use client'

import type { RichTextValue } from '@commerce/richtext'
import RichTextField from '@/components/fields/rich-text-field'
import DataCard from '@/components/layout/data-card'
import { collectionDetailContent } from '@/data/collections'
import { useCopy } from '@/hooks/use-copy'

type CollectionDescriptionCardProps = {
  description: unknown
  onChange: (patch: { description: unknown }) => void
}

/** Shopify's description card: the editor alone, its label kept for screen readers only. */
export default function CollectionDescriptionCard({
  description,
  onChange,
}: CollectionDescriptionCardProps) {
  // Hooks
  const { description: copy } = useCopy(collectionDetailContent)

  // Render logic
  return (
    <DataCard bodyClassName="[&_[data-slot=field-label]]:sr-only">
      <RichTextField
        label={copy.label}
        placeholder={copy.placeholder}
        value={description as RichTextValue | null}
        onChange={(value) => onChange({ description: value })}
        minHeight="8rem"
      />
    </DataCard>
  )
}
