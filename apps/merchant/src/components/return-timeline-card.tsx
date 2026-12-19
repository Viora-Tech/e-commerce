import { returnTimeline } from '@commerce/core/returns'
import { Text, View } from 'react-native'
import { returnsHi } from '@/data/hi/returns'
import { returnsCopy } from '@/data/returns'
import { useCopy } from '@/lib/copy'
import { clock, shortDate } from '@/lib/format'
import type { ReturnDetail } from '@/lib/return-types'
import Eyebrow from './eyebrow'
import TrayCard from './tray-card'

type ReturnTimelineCardProps = { detail: ReturnDetail }

/** When each step of the return happened; steps still ahead stay grey. */
export default function ReturnTimelineCard({ detail: r }: ReturnTimelineCardProps) {
  // Hooks
  const { detail: copy } = useCopy(returnsCopy, returnsHi)

  return (
    <TrayCard gapClass="gap-3">
      <Eyebrow>{copy.history}</Eyebrow>
      {returnTimeline(r).map((s) => (
        <View key={s.key} className="flex-row items-center gap-3">
          <View className={`size-2 rounded-full ${s.done ? 'bg-graph' : 'bg-chip'}`} />
          <Text
            className={`min-w-0 flex-1 font-body-medium text-body ${s.done ? 'text-ink' : 'text-muted'}`}
          >
            {copy.step[s.key]}
          </Text>
          {s.done && s.at ? (
            <Text className="font-body text-small text-muted">
              {`${shortDate(s.at)}, ${clock(s.at)}`}
            </Text>
          ) : null}
        </View>
      ))}
    </TrayCard>
  )
}
