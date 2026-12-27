'use client'

import type { ReactNode } from 'react'
import { findItemBlock } from '@/lib/customize-item-blocks'
import { useSelectedBlock } from '@/lib/selected-block'
import ItemBlockInspector from '../customize/item-block-inspector'

type OwnItemFocusProps = {
  className?: string | undefined
  sectionLabel: string
  blockId: string
  /** The section's own settings, when that list item is gone. */
  children: ReactNode
}

/** One list item picked in Layers: its settings alone (the Puck editor's `ItemBlockInspector`). */
export default function OwnItemFocus({
  className,
  sectionLabel,
  blockId,
  children,
}: OwnItemFocusProps) {
  // Hooks
  const { selected, components } = useSelectedBlock()

  // Early returns
  if (!selected || !findItemBlock(selected.props, components[selected.type]?.fields, blockId))
    return children

  // Render logic
  return (
    <div className={className}>
      <ItemBlockInspector section={selected} sectionLabel={sectionLabel} blockId={blockId} />
    </div>
  )
}
