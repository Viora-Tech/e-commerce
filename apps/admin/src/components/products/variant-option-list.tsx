'use client'

import SortableStack from '@/components/layout/sortable-stack'
import { reorderLabels } from '@/data/common'
import { useCopy } from '@/hooks/use-copy'
import type { Facets, OptionRow } from './form-state'
import OptionChip from './option-chip'
import OptionEditor from './option-editor'

type VariantOptionListProps = {
  options: OptionRow[]
  /** The option opened for editing; unfinished options stay open regardless. */
  editing: number | null
  storeOptions: Facets['options']
  onReorder: (options: OptionRow[]) => void
  onEdit: (index: number | null) => void
  onName: (index: number, name: string) => void
  onValues: (index: number, values: string[]) => void
  onRename: (index: number, from: string, to: string) => void
  onRemove: (index: number) => void
}

/** An option still being set up (no name or no value) stays open; a folded row would hide the gap. */
const unfinished = (o: OptionRow) => !o.name.trim() || !o.values.some((v) => v.trim())

/** The product's options in one bordered list, dragged by their grips to reorder; each one folded
 *  to its name and values, or opened inline to edit. */
export default function VariantOptionList({
  options,
  editing,
  storeOptions,
  onReorder,
  onEdit,
  onName,
  onValues,
  onRename,
  onRemove,
}: VariantOptionListProps) {
  // Hooks
  const sortLabels = useCopy(reorderLabels)

  // Render logic
  const items = options.map((option, index) => ({
    id: option.id ?? `new-${index}`,
    option,
    index,
  }))

  return (
    <SortableStack
      items={items}
      onReorder={(next) => onReorder(next.map((i) => i.option))}
      getTitle={(i) => i.option.name || `#${i.index + 1}`}
      labels={sortLabels}
      className="flex flex-col overflow-hidden rounded-lg border border-border"
      itemClassName="bg-card not-last:border-b not-last:border-border"
      renderItem={({ option, index }, ctx) =>
        editing === index || unfinished(option) ? (
          <OptionEditor
            index={index}
            option={option}
            handle={ctx.handle}
            otherNames={options.filter((_, j) => j !== index).map((other) => other.name)}
            storeOptions={storeOptions}
            onName={(name) => onName(index, name)}
            onValues={(values) => onValues(index, values)}
            onRename={(from, to) => onRename(index, from, to)}
            onRemove={() => onRemove(index)}
            onDone={() => onEdit(null)}
          />
        ) : (
          <OptionChip option={option} handle={ctx.handle} onEdit={() => onEdit(index)} />
        )
      }
    />
  )
}
