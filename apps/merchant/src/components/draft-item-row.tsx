import { Text, View } from 'react-native'
import { newOrderHi } from '@/data/hi/new-order'
import { newOrderCopy } from '@/data/new-order'
import type { ItemFact } from '@/hooks/use-item-facts'
import { fill, useCopy } from '@/lib/copy'
import type { DraftItem } from '@/lib/draft-form'
import { money } from '@/lib/format'
import OrderThumb from './order-thumb'
import QuantityPill from './quantity-pill'

type DraftItemRowProps = {
  item: DraftItem
  fact: ItemFact | undefined
  onQuantity: (quantity: number) => void
}

/** An item on the order (Figma V2 New order): picture, price, stock and its count. */
export default function DraftItemRow({ item, fact, onQuantity }: DraftItemRowProps) {
  // Hooks
  const { items: copy } = useCopy(newOrderCopy, newOrderHi)

  // Render logic
  const stock = fact?.stock
  const price = money(item.pricePaise)
  const short = stock !== undefined && !item.giftCard && stock < item.quantity
  const line =
    stock === undefined || item.giftCard
      ? price
      : stock <= 0
        ? fill(copy.lineNone, { price })
        : fill(short ? copy.lineShort : copy.line, { price, n: stock })
  const name = { name: item.name }

  return (
    <View className="flex-row items-center gap-3 px-2.5 py-2">
      <OrderThumb uri={fact?.imageUrl ?? item.imageUrl} />
      <View className="min-w-0 flex-1 gap-0.5">
        <Text numberOfLines={2} className="font-body-medium text-body text-ink">
          {item.name}
        </Text>
        <Text
          numberOfLines={2}
          className={`font-body text-note ${short ? 'text-bad' : 'text-muted'}`}
        >
          {line}
        </Text>
      </View>
      <QuantityPill
        quantity={item.quantity}
        plusLabel={fill(copy.more, name)}
        minusLabel={fill(item.quantity > 1 ? copy.less : copy.remove, name)}
        onChange={onQuantity}
      />
    </View>
  )
}
