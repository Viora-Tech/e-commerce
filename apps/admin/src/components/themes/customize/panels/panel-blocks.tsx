'use client'

import { ChevronRight, Plus } from '@commerce/ui/icons'
import { cn } from '@commerce/ui/lib/utils'
import { SortableList } from '@commerce/ui/sortable'
import type { ReactNode } from 'react'
import { sectionSortLabels } from '@/data/customize'
import { useCopy } from '@/hooks/use-copy'
import { CHROME_FOCUS } from '@/lib/customize-chrome'

export type PanelBlock = { id: string; title: string; icon: ReactNode; hidden?: boolean }

type PanelBlocksProps = {
  /** The list's name, over it when `titled`, read out either way. */
  label: string
  titled?: boolean | undefined
  rows: PanelBlock[]
  addLabel?: string | undefined
  onAdd?: (() => void) | undefined
  onReorder: (before: string[], after: string[]) => void
  onOpen: (id: string, index: number) => void
}

const ROW = 'flex h-8 items-center gap-2 rounded-md text-caption'

/**
 * The blocks inside the open one, in its panel (frames 96 to 98): drag to order, click to open
 * one's own settings, "Add" at the end.
 */
export default function PanelBlocks({
  label,
  titled = false,
  rows,
  addLabel,
  onAdd,
  onReorder,
  onOpen,
}: PanelBlocksProps) {
  // Hooks
  const sortLabels = useCopy(sectionSortLabels)

  // Render logic
  return (
    <section aria-label={label} className="flex flex-col gap-2">
      {titled ? <h3 className="text-caption text-foreground">{label}</h3> : null}
      <div className="rounded-lg border border-border bg-muted/40 p-1">
        <SortableList
          items={rows}
          onReorder={(next) =>
            onReorder(
              rows.map((r) => r.id),
              next.map((r) => r.id),
            )
          }
          getTitle={(row) => row.title}
          labels={sortLabels}
          renderItem={(row, { handle }) => (
            <div className={cn(ROW, 'pl-1 hover:bg-muted')}>
              {handle}
              <button
                type="button"
                onClick={() => onOpen(row.id, rows.indexOf(row))}
                className={cn(
                  'flex h-full min-w-0 flex-1 items-center gap-2 rounded-md pr-1.5 text-left',
                  row.hidden ? 'text-muted-foreground' : 'text-foreground',
                  CHROME_FOCUS,
                )}
              >
                {row.icon}
                <span className="min-w-0 flex-1 truncate">{row.title}</span>
                <ChevronRight aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
              </button>
            </div>
          )}
        />
        {addLabel && onAdd ? (
          <button
            type="button"
            onClick={onAdd}
            className={cn(
              ROW,
              'w-full px-2 text-muted-foreground hover:bg-muted hover:text-foreground',
              CHROME_FOCUS,
            )}
          >
            <Plus aria-hidden className="size-3.5" />
            {addLabel}
          </button>
        ) : null}
      </div>
    </section>
  )
}
