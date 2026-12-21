import { ShoppingBasket } from 'lucide-react-native'
import { Text, View } from 'react-native'
import { unfinishedHi } from '@/data/hi/unfinished'
import { unfinishedCopy } from '@/data/unfinished'
import { fill, useCopy } from '@/lib/copy'
import { money } from '@/lib/format'
import { agoWords, type BasketDetail, sourceWord } from '@/lib/unfinished'
import IconTile from './icon-tile'
import StatusChip from './status-chip'
import TrayCard from './tray-card'

type BasketHeroCardProps = { basket: BasketDetail }

/** The top of Left checkout (Figma V2): what the basket is worth, and who it belongs to. */
export default function BasketHeroCard({ basket: b }: BasketHeroCardProps) {
  // Hooks
  const copy = useCopy(unfinishedCopy, unfinishedHi)

  // Render logic
  const { detail: words } = copy
  const source = sourceWord(b.attribution, copy)
  const n = b.ordersCount
  const before =
    n === 0 ? words.firstOrder : n === 1 ? words.orderOne : fill(words.orders, { n: n ?? 0 })

  return (
    <TrayCard inset="hero" gapClass="gap-2" edge={agoWords(b.updatedAt, copy.ago)}>
      <View className="flex-row items-center gap-3 pt-1">
        <IconTile icon={ShoppingBasket} tone="raised" />
        <Text className="font-body-medium text-body text-muted">{words.inBasket}</Text>
      </View>
      <Text
        numberOfLines={1}
        adjustsFontSizeToFit
        className="font-body-semibold text-hero tracking-hero text-ink"
      >
        {money(b.subtotalPaise)}
      </Text>
      <View className="flex-row flex-wrap gap-1.5">
        <StatusChip
          tone={b.recovered ? 'ok' : 'warn'}
          label={b.recovered ? copy.status.wonBack : words.notPaid}
        />
        {n === null ? null : <StatusChip tone="idle" label={before} />}
        {source ? <StatusChip tone="idle" label={fill(copy.from, { source })} /> : null}
        {b.recoverySentAt && !b.recovered ? (
          <StatusChip tone="info" label={copy.status.reminded} />
        ) : null}
      </View>
    </TrayCard>
  )
}
