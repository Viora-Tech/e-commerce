'use client'

import { CalendarIcon, CheckIcon } from '@commerce/ui/icons'
import { cn } from '@commerce/ui/lib/utils'
import { Button } from '@commerce/ui/shadcn/button'
import { Calendar } from '@commerce/ui/shadcn/calendar'
import { Input } from '@commerce/ui/shadcn/input'
import { Popover, PopoverContent, PopoverTrigger } from '@commerce/ui/shadcn/popover'
import { useState } from 'react'
import { GIFT_CARD_EXPIRY_YEARS, giftCardExpiryContent } from '@/data/gift-cards'
import { useCopy, useFormat } from '@/hooks/use-copy'

type ExpiryPickerProps = {
  /** `YYYY-MM-DD`, or '' for no expiry. */
  value: string
  onChange: (value: string) => void
  /** Today in the store's zone (`YYYY-MM-DD`): the earliest day allowed. */
  today: string
  id?: string
}

const DAY = /^\d{4}-\d{2}-\d{2}$/
const LABEL = { day: 'numeric', month: 'short', year: 'numeric' } as const
const pad = (n: number) => String(n).padStart(2, '0')

/** The same day `years` later (29 Feb rolls to 1 Mar). */
function addYears(day: string, years: number): string {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number]
  const next = new Date(Date.UTC(y + years, m - 1, d))
  return `${next.getUTCFullYear()}-${pad(next.getUTCMonth() + 1)}-${pad(next.getUTCDate())}`
}

const toLocal = (day: string) => (DAY.test(day) ? new Date(`${day}T00:00:00`) : undefined)
const toDay = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`

/**
 * Shopify's expiry pill on Create gift card: "Doesn't expire" until a date is chosen. The
 * popover has quick picks on the left (none, 1, 3, 5 years) and a typed date plus calendar on
 * the right; nothing changes until Done.
 */
export default function ExpiryPicker({ value, onChange, today, id }: ExpiryPickerProps) {
  // Hooks
  const copy = useCopy(giftCardExpiryContent)
  const fmt = useFormat()
  const [open, setOpen] = useState(false)
  const [draft, setDraft] = useState(value)

  // Event handlers
  const handleOpenChange = (next: boolean) => {
    if (next) setDraft(value)
    setOpen(next)
  }

  const handleDone = () => {
    onChange(draft)
    setOpen(false)
  }

  // Render logic
  const presets = [
    { key: 'none', label: copy.none, day: '' },
    ...GIFT_CARD_EXPIRY_YEARS.map((n) => ({
      key: String(n),
      label: copy.years(n),
      day: addYears(today, n),
    })),
  ]
  const valid = draft === '' || (DAY.test(draft) && draft >= today)
  const label = value ? fmt.pattern(new Date(`${value}T12:00:00Z`), LABEL) : copy.noneButton

  return (
    <Popover open={open} onOpenChange={handleOpenChange}>
      <PopoverTrigger
        id={id}
        className="inline-flex h-7 w-fit items-center gap-1.5 rounded-md bg-muted px-2 text-body-strong text-foreground outline-none hover:bg-muted/80 focus-visible:ring-3 focus-visible:ring-ring/50"
      >
        <CalendarIcon className="size-3.5" aria-hidden="true" />
        {label}
      </PopoverTrigger>
      <PopoverContent align="start" className="w-auto p-0">
        <div className="flex flex-col sm:flex-row">
          <ul className="flex flex-col gap-0.5 border-border p-2 sm:w-52 sm:border-r">
            {presets.map((p) => (
              <li key={p.key}>
                <button
                  type="button"
                  onClick={() => setDraft(p.day)}
                  className={cn(
                    'flex w-full items-center justify-between rounded-md px-2 py-1.5 text-left text-body hover:bg-muted',
                    draft === p.day && 'bg-muted text-body-strong',
                  )}
                >
                  {p.label}
                  {draft === p.day ? <CheckIcon className="size-4" aria-hidden="true" /> : null}
                </button>
              </li>
            ))}
          </ul>
          <div className="flex flex-col gap-2 p-2">
            <Input
              aria-label={copy.datePlaceholder}
              placeholder={copy.datePlaceholder}
              value={draft}
              aria-invalid={!valid || undefined}
              onChange={(e) => setDraft(e.target.value.trim())}
            />
            <Calendar
              mode="single"
              selected={toLocal(draft)}
              defaultMonth={toLocal(draft) ?? toLocal(today)}
              onSelect={(d) => d && setDraft(toDay(d))}
              disabled={toLocal(today) ? [{ before: toLocal(today) as Date }] : []}
            />
          </div>
        </div>
        <div className="flex justify-end gap-2 border-border border-t p-2">
          <Button variant="outline" size="sm" onClick={() => setOpen(false)}>
            {copy.cancel}
          </Button>
          <Button size="sm" onClick={handleDone} disabled={!valid}>
            {copy.done}
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  )
}
