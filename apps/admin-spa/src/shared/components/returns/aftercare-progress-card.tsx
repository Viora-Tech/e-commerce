import { type AftercareTimes, aftercareTimeline } from '@commerce/core/returns'
import DataCard from '@/components/layout/data-card'
import Timeline from '@/components/layout/timeline'
import { exchangeDetailContent } from '@/data/aftercare'
import { returnDetailContent } from '@/data/returns'
import { warrantyDetailContent } from '@/data/warranty-claims'
import { useCopy } from '@/hooks/use-copy'
import { formatWhen } from '@/lib/format-date'
import type { AftercareCardProps } from './aftercare-types'

const asDate = (v: Date | string | null): Date | null => (v ? new Date(v) : null)

/** The steps of an exchange or a claim, each with its time or "Not yet". */
export default function AftercareProgressCard({
  detail: r,
  more,
}: Omit<AftercareCardProps, 'onChanged'>) {
  // Hooks
  const copy = useCopy(exchangeDetailContent)
  const { timeline, pending } = useCopy(returnDetailContent)
  const { test } = useCopy(warrantyDetailContent)

  // Render logic
  const times: AftercareTimes = {
    kind: more.kind === 'warranty' ? 'warranty' : 'exchange',
    status: r.status,
    resolution: r.resolution,
    requestedAt: new Date(r.requestedAt),
    approvedAt: asDate(r.approvedAt),
    rejectedAt: asDate(r.rejectedAt),
    pickupArrangedAt: asDate(r.pickupArrangedAt),
    receivedAt: asDate(r.receivedAt),
    testedAt: asDate(r.testedAt),
    resolvedAt: asDate(r.resolvedAt),
    sentBackAt: asDate(r.sentBackAt),
    offer: r.offer ? { answer: r.offer.answer, answeredAt: asDate(r.offer.answeredAt) } : null,
    newItemSentAt: asDate(more.newOrder?.sentAt ?? null),
  }
  const steps = aftercareTimeline(times)

  return (
    <DataCard title={timeline}>
      <Timeline
        variant="steps"
        items={steps.map((s) => ({
          id: s.key,
          title:
            s.key === 'tested' && s.done && r.testResult
              ? test.tested(test.options[r.testResult].label)
              : copy.steps[s.key],
          time: s.done && s.at ? formatWhen(s.at) : pending,
          tone: !s.done ? 'pending' : s.key === 'rejected' ? 'danger' : 'success',
        }))}
      />
    </DataCard>
  )
}
