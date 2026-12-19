import { Text, View } from 'react-native'
import { returnsHi } from '@/data/hi/returns'
import { returnsCopy } from '@/data/returns'
import { useCopy } from '@/lib/copy'
import { money } from '@/lib/format'
import type { ReturnDetail } from '@/lib/return-types'
import Eyebrow from './eyebrow'
import TrayCard from './tray-card'

type ReturnFactsCardProps = { detail: ReturnDetail }

type Fact = { key: string; label: string; value: string }

/** One line, or nothing when there is no value for it. */
function fact(key: string, label: string, value: string | null | undefined): Fact[] {
  return value ? [{ key, label, value }] : []
}

/** The facts behind a return: what they want, the money, its condition and how it ended. */
export default function ReturnFactsCard({ detail: r }: ReturnFactsCardProps) {
  // Hooks
  const copy = useCopy(returnsCopy, returnsHi)

  // Render logic
  const { detail: words } = copy
  const restocked = r.restockedAt ? words.yes : words.no
  const facts = [
    ...fact('wants', words.wants, r.preferredResolution && words.wanted[r.preferredResolution]),
    ...fact('paid', words.paid, r.refundablePaise > 0 ? money(r.refundablePaise) : null),
    ...fact('declined', words.declined, r.status === 'rejected' ? r.decisionNote : null),
    ...fact('condition', words.condition, r.condition && copy.act.receiveSheet[r.condition]),
    ...fact('conditionNote', words.conditionNote, r.conditionNote),
    ...fact('restocked', words.restocked, r.receivedAt ? restocked : null),
    ...fact('outcome', words.outcome, r.resolution && words.outcomes[r.resolution]),
    ...fact('refunded', words.refunded, r.refundAmountPaise ? money(r.refundAmountPaise) : null),
  ]

  // Early returns
  if (facts.length === 0) return null

  return (
    <TrayCard gapClass="gap-3">
      <Eyebrow>{words.facts}</Eyebrow>
      {facts.map((f) => (
        <View key={f.key} className="flex-row items-baseline justify-between gap-4">
          <Text className="font-body text-body text-muted">{f.label}</Text>
          <Text className="min-w-0 flex-1 text-right font-body-medium text-body text-ink">
            {f.value}
          </Text>
        </View>
      ))}
    </TrayCard>
  )
}
