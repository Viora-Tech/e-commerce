import { Button } from '@commerce/ui/shadcn/button'
import StatusChip from '@/components/layout/status-chip'
import type { ResourceColumnSpec } from '@/components/table/resource-table'
import type { brandClaimContent } from '@/data/warranty-claims'
import type { api } from '@/lib/api-client'
import type { Formatters } from '@/lib/format'
import { variantName } from './aftercare-types'
import { daysBetween } from './brand-claim-days'

export type WaitingBrandClaim = Awaited<ReturnType<typeof api.aftercare.listBrandClaims>>[number]

/** Waits this long turn amber, then red. */
const SLOW_DAYS = 20
export const LATE_DAYS = 30

/** The Brand claims table: claim, item, brand, when it was sent, how long it waits, the amount. */
export function brandClaimColumns(
  copy: (typeof brandClaimContent)['page'],
  fmt: Formatters,
  now: Date,
  /** The button that takes the brand's answer. */
  answer: { label: string; onAnswer: (claim: WaitingBrandClaim) => void },
): ResourceColumnSpec<WaitingBrandClaim>[] {
  const c = copy.columns
  return [
    {
      id: 'claim',
      title: c.claim,
      hideable: false,
      sortValue: (r) => r.number,
      className: 'w-32',
      render: (r) => (
        <span className="flex flex-col text-left">
          <span className="font-medium text-ink-strong tabular-nums">{r.label}</span>
          <span className="text-caption text-muted-foreground">{copy.order(r.orderNumber)}</span>
        </span>
      ),
    },
    {
      id: 'item',
      title: c.item,
      align: 'start',
      className: 'whitespace-normal',
      render: (r) => (
        <span className="flex flex-col text-left">
          <span className="line-clamp-1 font-medium text-ink-strong">{r.item}</span>
          <span className="line-clamp-1 text-caption text-muted-foreground">
            {[variantName(r.variantTitle, ''), r.serialNumber].filter(Boolean).join(' · ')}
          </span>
        </span>
      ),
    },
    { id: 'brand', title: c.brand, sortValue: (r) => r.brand, render: (r) => r.brand },
    {
      id: 'sent',
      title: c.sent,
      sortValue: (r) => new Date(r.sentAt).getTime(),
      render: (r) => <span className="tabular-nums">{fmt.date(r.sentAt)}</span>,
    },
    {
      id: 'waiting',
      title: c.waiting,
      sortValue: (r) => -new Date(r.sentAt).getTime(),
      render: (r) => {
        const days = daysBetween(r.sentAt, now)
        return (
          <StatusChip
            tone={days > LATE_DAYS ? 'danger' : days >= SLOW_DAYS ? 'attention' : 'neutral'}
          >
            {copy.days(days)}
          </StatusChip>
        )
      },
    },
    {
      id: 'asked',
      title: c.asked,
      align: 'end',
      sortValue: (r) => r.askedPaise,
      render: (r) => <span className="font-medium tabular-nums">{fmt.money(r.askedPaise)}</span>,
    },
    {
      id: 'answer',
      title: '',
      align: 'end',
      hideable: false,
      render: (r) => (
        <Button
          size="sm"
          variant="outline"
          onClick={(e) => {
            e.stopPropagation()
            answer.onAnswer(r)
          }}
        >
          {answer.label}
        </Button>
      ),
    },
  ]
}
