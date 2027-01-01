'use client'

import {
  CancelCircle,
  MessageSquare,
  Plus,
  RotateCcw,
  Send,
  ShoppingBag,
  Undo,
} from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import { Textarea } from '@commerce/ui/shadcn/textarea'
import { type FormEvent, useState } from 'react'
import { toast } from 'sonner'
import DataCard from '@/components/layout/data-card'
import EmptyState from '@/components/layout/empty-state'
import Timeline, { type TimelineGroup } from '@/components/layout/timeline'
import { customerPageContent } from '@/data/customer-page'
import { CHANNEL_LABEL } from '@/data/customer-privacy'
import { customerDetailContent } from '@/data/customers'
import { notificationsSettingsContent } from '@/data/notifications'
import { orderCancelContent } from '@/data/order-edit'
import { useCopy, useFormat } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'
import { dayKey } from '@/lib/format-date'
import { formatPaise } from '@/lib/money'
import { type ActivityEvent, activityFor, type CustomerDetail } from './customer-detail-types'

type CustomerTimelineCardProps = {
  customer: CustomerDetail
  /** A comment was posted: reload the customer so it shows in the list. */
  onChanged: () => void
}

/** Entries shown before "Show older"; the card never grows past a screen on its own. */
const SHOWN = 10

function iconFor(e: ActivityEvent) {
  if (e.kind === 'order') return ShoppingBag
  if (e.kind === 'message') return Send
  if (e.kind === 'note') return MessageSquare
  return e.event === 'refund' ? Undo : e.event === 'return' ? RotateCcw : CancelCircle
}

/**
 * Shopify's customer Timeline: a comment box for the team at the top, then everything about
 * them grouped by day, newest first: orders placed, messages the store sent (with the ones that
 * failed or were skipped), staff comments and notes, and cancellations, returns and refunds.
 */
export default function CustomerTimelineCard({ customer, onChanged }: CustomerTimelineCardProps) {
  // Hooks
  const detail = useCopy(customerDetailContent)
  const copy = useCopy(customerPageContent)
  const names = useCopy(notificationsSettingsContent)
  const cancel = useCopy(orderCancelContent)
  const fmt = useFormat()
  const [comment, setComment] = useState('')
  const [posting, setPosting] = useState(false)
  const [all, setAll] = useState(false)

  // Helpers
  const describeMessage = (e: Extract<ActivityEvent, { kind: 'message' }>): string => {
    // Plain names, never codes ("refund_issued", audit #42): the Notifications page's own names.
    const what =
      detail.timeline.template[e.template] ?? names.messages[e.template]?.name ?? e.template
    const channel =
      CHANNEL_LABEL[e.channel as keyof typeof CHANNEL_LABEL] ??
      names.channels[e.channel] ??
      e.channel
    if (e.status === 'failed') return detail.activity.failed(what)
    if (e.status === 'skipped') return copy.timeline.skipped(what)
    if (e.status === 'queued') return copy.timeline.queued(what)
    return detail.activity.sent(what, channel)
  }

  const describeOrderEvent = (e: Extract<ActivityEvent, { kind: 'orderEvent' }>): string => {
    const a = detail.activity
    if (e.event === 'refund') return a.refunded(formatPaise(e.amountPaise ?? 0), e.orderNumber)
    if (e.event === 'return') {
      return (e.rto ? a.rto : a.returned)(e.orderNumber, e.returnNumber ?? 0)
    }
    const reason = e.reason
      ? (cancel.reasons[e.reason as keyof typeof cancel.reasons] ?? null)
      : null
    return a.cancelled(e.orderNumber, reason)
  }

  const describe = (e: ActivityEvent): string => {
    if (e.kind === 'order') return detail.activity.placed(e.number, formatPaise(e.totalPaise))
    if (e.kind === 'note') return e.body
    if (e.kind === 'orderEvent') return describeOrderEvent(e)
    return describeMessage(e)
  }

  // Event handlers
  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault()
    const body = comment.trim()
    if (!body) return
    setPosting(true)
    try {
      await api.customers.addNote({ customerId: customer.id, body })
      setComment('')
      toast.success(copy.timeline.posted)
      onChanged()
    } catch {
      toast.error(copy.timeline.failed)
    } finally {
      setPosting(false)
    }
  }

  // Render logic
  const events = activityFor(customer).filter((e) => !Number.isNaN(new Date(e.at).getTime()))
  const visible = all ? events : events.slice(0, SHOWN)
  const hidden = events.length - visible.length
  const groups: TimelineGroup[] = []
  for (const e of visible) {
    const key = dayKey(e.at)
    const item = {
      id: e.id,
      title: describe(e),
      detail: e.kind === 'note' ? (e.author ?? undefined) : undefined,
      at: e.at,
      icon: iconFor(e),
      tone:
        e.kind === 'message' && e.status === 'failed' ? ('danger' as const) : ('neutral' as const),
      preserveLines: e.kind === 'note',
    }
    const last = groups.at(-1)
    if (last?.key === key) last.items.push(item)
    else groups.push({ key, label: fmt.day(e.at), items: [item] })
  }

  return (
    <DataCard title={copy.timeline.heading}>
      <form onSubmit={handleSubmit} className="flex flex-col gap-2">
        <Textarea
          value={comment}
          onChange={(e) => setComment(e.target.value)}
          placeholder={copy.timeline.placeholder}
          aria-label={copy.timeline.placeholder}
          maxLength={2000}
          rows={2}
        />
        <div className="flex items-center justify-between gap-2">
          <span className="text-caption text-muted-foreground">{copy.timeline.hint}</span>
          <Button
            type="submit"
            size="sm"
            variant="outline"
            loading={posting}
            disabled={posting || !comment.trim()}
          >
            <Plus aria-hidden="true" />
            {copy.timeline.post}
          </Button>
        </div>
      </form>

      <div className="mt-4">
        {events.length === 0 ? (
          <EmptyState variant="inline" body={copy.timeline.empty} />
        ) : (
          <>
            <Timeline groups={groups} />
            {events.length > SHOWN ? (
              <Button
                variant="ghost"
                size="sm"
                className="mt-3 -ml-2"
                onClick={() => setAll((open) => !open)}
              >
                {all ? copy.timeline.less : copy.timeline.more(hidden)}
              </Button>
            ) : null}
          </>
        )}
      </div>
    </DataCard>
  )
}
