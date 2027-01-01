'use client'

import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@commerce/ui/shadcn/select'
import { inboxHomeContent } from '@/data/inbox-home'
import { useCopy } from '@/hooks/use-copy'
import { usePathname, useRouter } from '@/lib/navigation'

type InboxMetricsPeriodProps = {
  /** The period shown, in days. */
  days: number
}

const INBOX_PERIODS = ['1', '7', '30', '90', '365'] as const

/** Shopify Inbox's "Last 30 days ⌄" beside Metrics: Today, 7, 30, 90 days or a year (`?days=`). */
export default function InboxMetricsPeriod({ days }: InboxMetricsPeriodProps) {
  // Hooks
  const router = useRouter()
  const pathname = usePathname()
  const copy = useCopy(inboxHomeContent.metrics)

  // Render logic
  const value = INBOX_PERIODS.find((p) => Number(p) === days) ?? '30'

  return (
    <Select
      value={value}
      onValueChange={(v) => {
        if (v === null) return
        router.replace(v === '30' ? pathname : `${pathname}?days=${v}`, { scroll: false })
      }}
    >
      <SelectTrigger size="sm" aria-label={copy.period} className="w-auto">
        <SelectValue />
      </SelectTrigger>
      <SelectContent align="end" className="w-auto">
        {INBOX_PERIODS.map((p) => (
          <SelectItem key={p} value={p}>
            {copy.periods[p]}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}
