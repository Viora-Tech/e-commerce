'use client'

import { cn } from '@commerce/ui/lib/utils'
import { socialContent } from '@/data/social'
import { useCopy } from '@/hooks/use-copy'

type DayPickerProps = {
  /** Chosen days of the week, 0 = Sunday. */
  value: number[]
  onChange: (days: number[]) => void
  label: string
}

/** A strip of seven day toggles (SS's routine days), Monday first. */
export default function DayPicker({ value, onChange, label }: DayPickerProps) {
  // Hooks
  const copy = useCopy(socialContent)

  // Event handlers
  const handleToggle = (day: number) =>
    onChange(
      value.includes(day) ? value.filter((d) => d !== day) : [...value, day].sort((a, b) => a - b),
    )

  // Render logic
  const order = [1, 2, 3, 4, 5, 6, 0]

  return (
    <fieldset aria-label={label} className="m-0 flex flex-wrap gap-1.5 border-0 p-0">
      {order.map((day) => {
        const on = value.includes(day)
        return (
          <button
            key={day}
            type="button"
            aria-pressed={on}
            onClick={() => handleToggle(day)}
            className={cn(
              'h-9 min-w-[3rem] rounded-md border px-2 text-body transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
              on
                ? 'border-primary bg-primary text-primary-foreground'
                : 'border-border bg-card text-foreground hover:bg-muted',
            )}
          >
            {copy.calendar.weekdays[day]}
          </button>
        )
      })}
    </fieldset>
  )
}
