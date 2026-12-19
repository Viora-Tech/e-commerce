import { Fragment } from 'react'
import { Text, View } from 'react-native'
import { productsHi } from '@/data/hi/products'
import { productsCopy } from '@/data/products'
import { fill, useCopy } from '@/lib/copy'
import { CARD_PRESS_SCALE } from '@/lib/motion'
import { itemName } from '@/lib/product-words'
import type { CodeMatch } from '@/lib/types'
import Divider from './divider'
import PressScale from './press-scale'
import ProductThumb from './product-thumb'
import StaggerItem from './stagger-item'
import TrayCard from './tray-card'

type StockMatchListProps = { matches: CodeMatch[]; onPick: (variantId: string) => void }

/** Several variants carry the same code: which one is in your hand? */
export default function StockMatchList({ matches, onPick }: StockMatchListProps) {
  // Hooks
  const { addPage: copy } = useCopy(productsCopy, productsHi)

  return (
    <TrayCard inset="list" edge={copy.several}>
      <View className="pt-1.5">
        {matches.map((m, i) => (
          <Fragment key={m.variantId}>
            {i > 0 ? <Divider inset /> : null}
            <StaggerItem index={i}>
              <PressScale
                scale={CARD_PRESS_SCALE}
                accessibilityRole="button"
                onPress={() => onPick(m.variantId)}
                className="flex-row items-center gap-3 rounded-field p-2.5 active:bg-chip"
              >
                <ProductThumb uri={m.imageUrl} />
                <View className="min-w-0 flex-1 gap-1">
                  <Text numberOfLines={2} className="font-body-semibold text-row text-ink">
                    {itemName(m.productTitle, m.variantTitle)}
                  </Text>
                  {m.sku ? (
                    <Text numberOfLines={1} className="font-body text-small text-muted">
                      {fill(copy.sku, { sku: m.sku })}
                    </Text>
                  ) : null}
                </View>
              </PressScale>
            </StaggerItem>
          </Fragment>
        ))}
      </View>
    </TrayCard>
  )
}
