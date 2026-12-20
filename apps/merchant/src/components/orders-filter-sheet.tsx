import { useState } from 'react'
import { Text, View } from 'react-native'
import { ordersHi } from '@/data/hi/orders'
import { ordersCopy } from '@/data/orders'
import { useCopy } from '@/lib/copy'
import {
  filterCount,
  NO_FILTER,
  type OrderFilter,
  PARCEL_CHOICES,
  PAY_CHOICES,
  PLACE_CHOICES,
  PLACED_CHOICES,
} from '@/lib/order-filter'
import BottomSheet from './bottom-sheet'
import ChoiceChips from './choice-chips'
import PillButton from './pill-button'
import TrayCard from './tray-card'

type OrdersFilterSheetProps = {
  open: boolean
  value: OrderFilter
  onChange: (filter: OrderFilter) => void
  onClose: () => void
}

/** The Orders filter: payment, parcel, when it was placed and where it goes. */
export default function OrdersFilterSheet({
  open,
  value,
  onChange,
  onClose,
}: OrdersFilterSheetProps) {
  // Hooks
  const { filter: copy } = useCopy(ordersCopy, ordersHi)
  const [picked, setPicked] = useState(value)
  const [wasOpen, setWasOpen] = useState(open)

  // Opens with what is on now, not with answers left from a sheet that was closed.
  if (open !== wasOpen) {
    setWasOpen(open)
    if (open) setPicked(value)
  }

  // Event handlers
  const handleApply = (next: OrderFilter) => () => {
    onChange(next)
    onClose()
  }

  return (
    <BottomSheet open={open} onClose={onClose}>
      <Text
        accessibilityRole="header"
        className="px-1 font-body-semibold text-page tracking-name text-ink"
      >
        {copy.title}
      </Text>
      <TrayCard gapClass="gap-5">
        <ChoiceChips
          label={copy.pay}
          options={PAY_CHOICES.map((v) => ({ value: v, label: copy.pays[v] }))}
          value={picked.pay}
          onChange={(pay) => setPicked({ ...picked, pay })}
        />
        <ChoiceChips
          label={copy.parcel}
          options={PARCEL_CHOICES.map((v) => ({ value: v, label: copy.parcels[v] }))}
          value={picked.parcel}
          onChange={(parcel) => setPicked({ ...picked, parcel })}
        />
        <ChoiceChips
          label={copy.placed}
          options={PLACED_CHOICES.map((v) => ({ value: v, label: copy.placeds[v] }))}
          value={picked.placed}
          onChange={(placed) => setPicked({ ...picked, placed })}
        />
        <ChoiceChips
          label={copy.place}
          options={PLACE_CHOICES.map((v) => ({ value: v, label: copy.places[v] }))}
          value={picked.place}
          onChange={(place) => setPicked({ ...picked, place })}
        />
      </TrayCard>
      <View className="gap-2">
        <PillButton label={copy.show} arrow haptic onPress={handleApply(picked)} />
        {filterCount(picked) > 0 || filterCount(value) > 0 ? (
          <PillButton label={copy.clear} tone="light" onPress={handleApply(NO_FILTER)} />
        ) : null}
      </View>
    </BottomSheet>
  )
}
