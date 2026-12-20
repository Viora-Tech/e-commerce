import { ScanBarcode, Search, X } from 'lucide-react-native'
import { useState } from 'react'
import { Alert, Text, TextInput, View } from 'react-native'
import { newOrderHi } from '@/data/hi/new-order'
import { newOrderCopy } from '@/data/new-order'
import { useItemFacts } from '@/hooks/use-item-facts'
import { useCan } from '@/hooks/use-member'
import { useTheme } from '@/hooks/use-theme'
import { priced, useTypedSearch, type VariantHit } from '@/hooks/use-variant-search'
import { fill, useCopy } from '@/lib/copy'
import type { DraftItem } from '@/lib/draft-form'
import { ICON_STROKE } from '@/lib/theme'
import Divider from './divider'
import DraftItemRow from './draft-item-row'
import ErrorCard from './error-card'
import PressScale from './press-scale'
import ScanItemSheet from './scan-item-sheet'
import SkeletonRows from './skeleton-rows'
import StaggerItem from './stagger-item'
import TrayCard from './tray-card'
import VariantHitRow from './variant-hit-row'

type DraftItemsCardProps = {
  items: DraftItem[]
  onAdd: (item: DraftItem) => void
  onQuantity: (key: string, quantity: number) => void
}

/** ITEMS (Figma V2 New order): search or scan, what was found, and what is on the order. */
export default function DraftItemsCard({ items, onAdd, onQuantity }: DraftItemsCardProps) {
  // Hooks
  const { items: copy } = useCopy(newOrderCopy, newOrderHi)
  const { scheme, colors } = useTheme()
  const can = useCan()
  const [text, setText] = useState('')
  const [scanning, setScanning] = useState(false)
  const { asking, found, hits } = useTypedSearch(text)
  const facts = useItemFacts([
    ...items.filter((i) => !i.custom).map((i) => i.key),
    ...hits.map((h) => h.key),
  ])

  // Event handlers
  const handlePick = (hit: VariantHit) => {
    const item = priced(hit)
    if (!item) {
      Alert.alert(copy.noPriceTitle, copy.noPriceBody)
      return
    }
    onAdd(item)
    setText('')
  }

  // Render logic
  const mayScan = can('inventory.read')
  const words =
    asking && found.isSuccess && hits.length === 0
      ? fill(copy.none, { q: asking })
      : items.length === 0 && !asking
        ? copy.empty
        : null

  return (
    <>
      <TrayCard inset="list" edge={copy.edge}>
        <View className="m-1.5 min-h-12 flex-row items-center gap-2.5 rounded-full bg-chip pl-4 pr-1">
          <Search size={19} color={colors.muted} strokeWidth={ICON_STROKE} />
          <TextInput
            value={text}
            onChangeText={setText}
            accessibilityLabel={copy.search}
            placeholder={copy.search}
            placeholderTextColor={colors.muted}
            autoCapitalize="none"
            autoCorrect={false}
            keyboardAppearance={scheme}
            returnKeyType="search"
            maxLength={100}
            className="min-w-0 flex-1 py-3 font-body text-body text-ink"
          />
          {text ? (
            <PressScale
              accessibilityRole="button"
              accessibilityLabel={copy.clear}
              onPress={() => setText('')}
              className="size-11 items-center justify-center"
            >
              <X size={16} color={colors.muted} strokeWidth={ICON_STROKE} />
            </PressScale>
          ) : mayScan ? (
            <PressScale
              accessibilityRole="button"
              accessibilityLabel={copy.scan}
              onPress={() => setScanning(true)}
              className="size-11 items-center justify-center"
            >
              <ScanBarcode size={20} color={colors.ink} strokeWidth={ICON_STROKE} />
            </PressScale>
          ) : null}
        </View>
        {asking && found.isPending ? <SkeletonRows rows={2} /> : null}
        {asking && found.isError ? <ErrorCard onRetry={() => found.refetch()} /> : null}
        {words ? (
          <Text className="px-3 py-4 text-center font-body text-body text-muted">{words}</Text>
        ) : null}
        {hits.map((hit) => (
          <VariantHitRow
            key={hit.key}
            hit={hit}
            fact={facts[hit.key]}
            onPick={() => handlePick(hit)}
          />
        ))}
        {hits.length > 0 && items.length > 0 ? <Divider /> : null}
        {items.map((item) => (
          <StaggerItem key={item.key} index={0}>
            <DraftItemRow
              item={item}
              fact={facts[item.key]}
              onQuantity={(quantity) => onQuantity(item.key, quantity)}
            />
          </StaggerItem>
        ))}
      </TrayCard>
      <ScanItemSheet
        open={scanning}
        items={items}
        onAdd={onAdd}
        onClose={() => setScanning(false)}
      />
    </>
  )
}
