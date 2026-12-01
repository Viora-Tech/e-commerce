'use client'

import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@commerce/ui/shadcn/select'
import DateField from '@/components/fields/date-field'
import { filterPanelContent } from '@/data/filter-panel'
import { useCopy } from '@/hooks/use-copy'
import { DATE_CUSTOM, type DateGroup } from './types'

/* The select keeps `null` for "nothing chosen", so the empty choice travels under this
   stand-in. */
const NONE = '__none__'

type DateSectionProps = { group: DateGroup }

/**
 * A date filter: Any, the group's presets ("Last 7 days"), or a custom range whose From and To
 * fields show when picked. Either end may stay empty ("from 1 Oct").
 */
export default function DateSection({ group }: DateSectionProps) {
  // Hooks
  const copy = useCopy(filterPanelContent)

  // Event handlers
  const handlePreset = (next: string) => {
    if (next === DATE_CUSTOM) group.onChange({ ...group.value, preset: DATE_CUSTOM })
    else if (group.presets.some((p) => p.value === next)) {
      group.onChange({ preset: next, from: '', to: '' })
    } else group.onChange({ preset: null, from: '', to: '' })
  }

  // Render logic
  const custom = group.value.preset === DATE_CUSTOM

  return (
    <div className="flex flex-col gap-2">
      <Select
        value={group.value.preset ?? NONE}
        onValueChange={(v) => v !== null && handlePreset(v === NONE ? '' : v)}
      >
        <SelectTrigger aria-label={group.label} className="w-full">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={NONE}>{group.anyLabel}</SelectItem>
          {group.presets.map((p) => (
            <SelectItem key={p.value} value={p.value}>
              {p.label}
            </SelectItem>
          ))}
          <SelectItem value={DATE_CUSTOM}>{copy.custom}</SelectItem>
        </SelectContent>
      </Select>
      {custom ? (
        <div className="flex gap-2">
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <span className="text-period text-muted-foreground">{copy.from}</span>
            <DateField
              aria-label={copy.from}
              value={group.value.from}
              max={group.value.to || undefined}
              onChange={(v) => group.onChange({ ...group.value, from: v })}
            />
          </div>
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <span className="text-period text-muted-foreground">{copy.to}</span>
            <DateField
              aria-label={copy.to}
              value={group.value.to}
              min={group.value.from || undefined}
              onChange={(v) => group.onChange({ ...group.value, to: v })}
            />
          </div>
        </div>
      ) : null}
    </div>
  )
}
