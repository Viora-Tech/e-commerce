import { Fragment } from 'react'
import { Text, View } from 'react-native'
import { unfinishedHi } from '@/data/hi/unfinished'
import { unfinishedCopy } from '@/data/unfinished'
import { fill, useCopy } from '@/lib/copy'
import { money } from '@/lib/format'
import type { BasketDetail } from '@/lib/unfinished'
import Divider from './divider'
import OrderThumb from './order-thumb'
import TrayCard from './tray-card'

type BasketItemsCardProps = { lines: BasketDetail['lines'] }

/** What they left in the basket (Figma V2 Left checkout). */
export default function BasketItemsCard({ lines }: BasketItemsCardProps) {
  // Hooks
  const { detail: copy } = useCopy(unfinishedCopy, unfinishedHi)

  return (
    <TrayCard gapClass="gap-3.5">
      {lines.length === 0 ? (
        <Text className="font-body text-body text-muted">{copy.noItems}</Text>
      ) : null}
      {lines.map((l, i) => (
        <Fragment key={l.id}>
          {i > 0 ? <Divider /> : null}
          <View className="flex-row items-center gap-3.5">
            <OrderThumb uri={l.image} />
            <View className="min-w-0 flex-1 gap-1">
              <Text numberOfLines={2} className="font-body-medium text-body text-ink">
                {l.productTitle}
              </Text>
              <Text numberOfLines={1} className="font-body text-small text-muted">
                {[l.variantTitle, fill(copy.qty, { n: l.quantity })].filter(Boolean).join(' · ')}
              </Text>
            </View>
            <Text className="font-body-semibold text-body text-ink">{money(l.totalPaise)}</Text>
          </View>
        </Fragment>
      ))}
    </TrayCard>
  )
}
