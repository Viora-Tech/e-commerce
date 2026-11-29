'use client'

import { useSortable } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import type { KeyboardEvent, ReactNode } from 'react'
import DragHandle from './drag-handle'
import { TREE_SORT_TRANSITION } from './motion'
import type { SortableRowState } from './types'

type SortableTreeRowProps = {
  id: string
  state: Exclude<SortableRowState, 'overlay'>
  handleLabel: string
  reduced: boolean
  onHandleKeyDown: (event: KeyboardEvent<HTMLButtonElement>) => void
  onHandleBlur: (next: Element | null) => void
  children: (handle: ReactNode) => ReactNode
}

/** One SortableTree row: the sortable node, its handle carrying the pointer listeners and the keyboard lift. The row's surface for each state is drawn by `renderRow`. */
export default function SortableTreeRow({
  id,
  state,
  handleLabel,
  reduced,
  onHandleKeyDown,
  onHandleBlur,
  children,
}: SortableTreeRowProps) {
  // Hooks
  const sortable = useSortable({ id, transition: reduced ? null : TREE_SORT_TRANSITION })

  // Render logic
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition } = sortable
  const style = { transform: CSS.Translate.toString(transform), transition }
  const handle = (
    <DragHandle
      ref={setActivatorNodeRef}
      data-grip={id}
      label={handleLabel}
      lifted={state === 'lifted'}
      {...attributes}
      {...listeners}
      aria-pressed={state === 'lifted'}
      onKeyDown={onHandleKeyDown}
      onBlur={(event) => onHandleBlur(event.relatedTarget as Element | null)}
    />
  )

  // Each row draws its own card; the 0.25rem above it is the gap between cards (Shopify).
  return (
    <li ref={setNodeRef} style={style} className="relative pt-1">
      {children(handle)}
    </li>
  )
}
