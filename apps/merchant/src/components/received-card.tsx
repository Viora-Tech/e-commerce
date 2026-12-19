import { Text, View } from 'react-native'
import { serialsHi } from '@/data/hi/serials'
import { serialsCopy } from '@/data/serials'
import type { Received } from '@/hooks/use-receive'
import { fill, useCopy } from '@/lib/copy'
import { count } from '@/lib/format'
import PillButton from './pill-button'
import TrayCard from './tray-card'

type ReceivedCardProps = {
  received: Received
  /** Left out when nothing of this product is still to come. */
  onMore?: () => void
  onBack: () => void
}

/** What the receipt did: units in stock, serials saved, and the ones left out with why. */
export default function ReceivedCard({ received, onMore, onBack }: ReceivedCardProps) {
  // Hooks
  const { receive: copy } = useCopy(serialsCopy, serialsHi)

  // Render logic
  const { units, serials, leftOut } = received

  return (
    <TrayCard edge={copy.addedEdge} gapClass="gap-3">
      <View accessibilityLiveRegion="polite" className="gap-1 pt-1">
        <Text className="font-body-semibold text-page tracking-name text-ink">
          {fill(copy.added, { n: count(units) })}
        </Text>
        <Text className="font-body text-body text-muted">
          {fill(copy.addedSerials, { n: count(serials) })}
        </Text>
      </View>
      {leftOut.length > 0 ? (
        <View className="gap-1.5 rounded-field bg-warn-soft p-3.5">
          <Text className="font-body-semibold text-note text-warn-ink">{copy.leftOut}</Text>
          {leftOut.map((r) => (
            <Text key={`${r.serial}-${r.reason}`} className="font-body text-note text-warn-ink">
              {r.message}
            </Text>
          ))}
        </View>
      ) : null}
      <PillButton label={copy.back} arrow onPress={onBack} />
      {onMore ? <PillButton label={copy.next} tone="light" onPress={onMore} /> : null}
    </TrayCard>
  )
}
