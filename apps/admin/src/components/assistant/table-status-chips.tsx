'use client'

import type { ReportColumnKind } from '@commerce/api'
import { assistantContent } from '@/data/assistant'
import { useCopy } from '@/hooks/use-copy'
import { formatCell } from '@/lib/report-format'

type TableStatusChipsProps = {
  kind: ReportColumnKind
  options: { value: string; count: number }[]
  total: number
  /** The picked status, or null for All. */
  value: string | null
  onChange: (value: string | null) => void
}

/** Beautiful UI "Filter Table" chips (MIT, beautifului.dev): All plus one per status, with counts. */
export default function TableStatusChips({
  kind,
  options,
  total,
  value,
  onChange,
}: TableStatusChipsProps) {
  // Hooks
  const copy = useCopy(assistantContent)

  // Render logic
  const chips = [
    { key: null, label: copy.table.all, count: total },
    ...options.map((o) => ({ key: o.value, label: formatCell(kind, o.value), count: o.count })),
  ]

  return (
    <fieldset
      aria-label={copy.table.filterBy}
      className="no-scrollbar -mx-1 m-0 flex min-w-0 items-center gap-1 overflow-x-auto border-0 px-1 py-0.5"
    >
      {chips.map((chip) => {
        const active = chip.key === value
        return (
          <button
            key={chip.key ?? 'all'}
            type="button"
            aria-pressed={active}
            onClick={() => onChange(chip.key)}
            className={`flex h-6.5 shrink-0 items-center gap-1.5 rounded-full px-2.5 text-caption font-medium transition-[background-color,box-shadow,color] duration-200 ${active ? 'bg-background text-foreground shadow-xs ring-1 ring-border' : 'text-muted-foreground hover:bg-muted'}`}
          >
            {chip.label}
            <span
              className={`rounded-sm px-1 text-[0.656rem] tabular-nums ${active ? 'bg-muted text-muted-foreground' : 'text-muted-foreground/80'}`}
            >
              {chip.count}
            </span>
          </button>
        )
      })}
    </fieldset>
  )
}
