'use client'

import { Checkbox } from '@commerce/ui/shadcn/checkbox'
import { Input } from '@commerce/ui/shadcn/input'
import { Label } from '@commerce/ui/shadcn/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@commerce/ui/shadcn/select'
import { useState } from 'react'
import { dateRangeContent } from '@/data/date-range'
import { useCopy } from '@/hooks/use-copy'
import { LAST_UNITS, type LastUnit, lastRange } from '@/lib/home-range'

type LastRangeRowProps = {
  /** Called with the dates every time the count, unit or "Include today" changes. */
  onPick: (range: { from: string; to: string }) => void
}

/**
 * Shopify's "Last [30] [Days ⇕] [x] Include today" row at the top of the date picker: type a
 * number, pick days, weeks or months, and the calendar below jumps to that span.
 */
export default function LastRangeRow({ onPick }: LastRangeRowProps) {
  // Hooks
  const copy = useCopy(dateRangeContent.last)
  const [count, setCount] = useState('30')
  const [unit, setUnit] = useState<LastUnit>('days')
  const [includeToday, setIncludeToday] = useState(true)

  // Helpers
  const pick = (next: { count?: string; unit?: LastUnit; includeToday?: boolean }) => {
    const n = Number.parseInt(next.count ?? count, 10)
    if (!Number.isFinite(n) || n < 1) return
    onPick(lastRange(n, next.unit ?? unit, next.includeToday ?? includeToday))
  }

  // Event handlers
  const handleCount = (value: string) => {
    setCount(value)
    pick({ count: value })
  }

  const handleUnit = (value: string | null) => {
    const picked = LAST_UNITS.find((u) => u === value)
    if (!picked) return
    setUnit(picked)
    pick({ unit: picked })
  }

  const handleToday = (on: boolean) => {
    setIncludeToday(on)
    pick({ includeToday: on })
  }

  // Render logic
  return (
    <div className="flex flex-wrap items-center gap-2 text-body">
      <span>{copy.label}</span>
      <Input
        type="number"
        inputMode="numeric"
        min={1}
        max={999}
        aria-label={copy.count}
        value={count}
        onChange={(e) => handleCount(e.target.value)}
        className="h-8 w-20"
      />
      <Select value={unit} onValueChange={handleUnit}>
        <SelectTrigger size="sm" aria-label={copy.unit} className="w-28">
          <SelectValue>{copy.units[unit]}</SelectValue>
        </SelectTrigger>
        <SelectContent>
          {LAST_UNITS.map((u) => (
            <SelectItem key={u} value={u}>
              {copy.units[u]}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <Label className="flex items-center gap-2 font-normal">
        <Checkbox checked={includeToday} onCheckedChange={(on) => handleToday(Boolean(on))} />
        {copy.includeToday}
      </Label>
    </div>
  )
}
