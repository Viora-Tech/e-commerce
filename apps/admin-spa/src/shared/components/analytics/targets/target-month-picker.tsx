'use client'

import { CalendarIcon, ChevronLeftIcon, ChevronRightIcon } from '@commerce/ui/icons'
import { cn } from '@commerce/ui/lib/utils'
import { Button } from '@commerce/ui/shadcn/button'
import { Popover, PopoverContent, PopoverTrigger } from '@commerce/ui/shadcn/popover'
import { useState } from 'react'
import { analyticsTargetsContent } from '@/data/analytics-targets'
import { useCopy, useFormat } from '@/hooks/use-copy'
import { monthDate } from './target-format'

type TargetMonthPickerProps = {
  id: string
  /** `YYYY-MM`. */
  value: string
  onChange: (month: string) => void
}

const MONTHS = Array.from({ length: 12 }, (_, i) => String(i + 1).padStart(2, '0'))

/** Create target's Time period: a month, picked from a year of months with ‹ › for the year. */
export default function TargetMonthPicker({ id, value, onChange }: TargetMonthPickerProps) {
  // Hooks
  const copy = useCopy(analyticsTargetsContent)
  const fmt = useFormat()
  const [open, setOpen] = useState(false)
  const [year, setYear] = useState(Number(value.slice(0, 4)))

  // Event handlers
  const handleOpen = (next: boolean) => {
    if (next) setYear(Number(value.slice(0, 4)))
    setOpen(next)
  }

  const handlePick = (month: string) => {
    onChange(`${year}-${month}`)
    setOpen(false)
  }

  // Render logic
  const label = fmt.pattern(monthDate(value), { month: 'long', year: 'numeric' })

  return (
    <Popover open={open} onOpenChange={handleOpen}>
      <PopoverTrigger
        id={id}
        className="flex h-8 w-full items-center gap-2 rounded-lg border border-input bg-transparent px-2.5 text-left text-body transition-colors hover:bg-muted/50 focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
      >
        <CalendarIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        <span className="truncate">{label}</span>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-64 gap-2 p-3">
        <div className="flex items-center justify-between">
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={copy.previousYear}
            onClick={() => setYear((y) => y - 1)}
          >
            <ChevronLeftIcon aria-hidden="true" />
          </Button>
          <span className="text-body font-semibold text-ink-strong tabular-nums">{year}</span>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={copy.nextYear}
            onClick={() => setYear((y) => y + 1)}
          >
            <ChevronRightIcon aria-hidden="true" />
          </Button>
        </div>
        <div className="grid grid-cols-3 gap-1">
          {MONTHS.map((m) => {
            const key = `${year}-${m}`
            const picked = key === value
            return (
              <button
                key={m}
                type="button"
                aria-pressed={picked}
                onClick={() => handlePick(m)}
                className={cn(
                  'h-8 rounded-md text-body transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                  picked && 'bg-primary text-primary-foreground hover:bg-primary/90',
                )}
              >
                {fmt.pattern(monthDate(key), { month: 'short' })}
              </button>
            )
          })}
        </div>
      </PopoverContent>
    </Popover>
  )
}
