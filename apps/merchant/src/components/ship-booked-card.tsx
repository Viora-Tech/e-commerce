import { useState } from 'react'
import { Linking, Text, View } from 'react-native'
import { shipHi } from '@/data/hi/ship'
import { shipCopy } from '@/data/ship'
import { useParcelPickup } from '@/hooks/use-shipments'
import { fill, useCopy } from '@/lib/copy'
import { money } from '@/lib/format'
import type { BookedParcel, PickupGroup } from '@/lib/shipment-types'
import MoneyLine from './money-line'
import PickupSheet from './pickup-sheet'
import PillButton from './pill-button'
import TrayCard from './tray-card'

type ShipBookedCardProps = {
  parcel: BookedParcel
  /** The service that was tapped; the courier may have booked another one. */
  askedFor: string
  courierLabel: string
  hasPickup: boolean
  onDone: () => void
}

const isWebLink = (url: string | null): url is string => !!url && url.startsWith('https://')

/** The booking as the server saved it: courier, AWB, charge, label, tracking and its pickup. */
export default function ShipBookedCard({
  parcel,
  askedFor,
  courierLabel,
  hasPickup,
  onDone,
}: ShipBookedCardProps) {
  // Hooks
  const { done } = useCopy(shipCopy, shipHi)
  const pickup = useParcelPickup(parcel.id, hasPickup && !parcel.pickupId)
  const [sheet, setSheet] = useState<PickupGroup | null>(null)

  // Event handlers
  const handleTrack = () => {
    if (isWebLink(parcel.trackingUrl)) Linking.openURL(parcel.trackingUrl)
  }
  const handleLabel = () => {
    if (isWebLink(parcel.labelUrl)) Linking.openURL(parcel.labelUrl)
  }

  // Render logic
  const booked = parcel.serviceLabel ?? courierLabel
  const swapped = askedFor !== '' && parcel.serviceLabel !== null && askedFor !== booked
  const group = pickup.data ?? null

  return (
    <TrayCard inset="hero" gapClass="gap-4" edge={done.edge}>
      <View className="gap-1 pt-1">
        <Text className="font-body-medium text-row text-ink">{booked}</Text>
        <Text className="font-body text-small text-muted">{done.awb}</Text>
        <Text
          selectable
          numberOfLines={1}
          adjustsFontSizeToFit
          className="font-body-semibold text-figure tracking-name text-ink"
        >
          {parcel.waybill ?? done.noAwb}
        </Text>
      </View>
      {swapped ? (
        <View className="rounded-tile bg-warn-soft px-3.5 py-3">
          <Text className="font-body-medium text-note text-warn-ink">
            {fill(done.swapped, { asked: askedFor, booked })}
          </Text>
        </View>
      ) : null}
      {parcel.courierChargePaise === null ? null : (
        <MoneyLine label={done.charge} value={money(parcel.courierChargePaise)} />
      )}
      <View className="gap-2">
        {group ? (
          <PillButton label={done.pickup} arrow haptic onPress={() => setSheet(group)} />
        ) : null}
        {isWebLink(parcel.labelUrl) ? (
          <PillButton label={done.label} tone="strong" onPress={handleLabel} />
        ) : parcel.labelUrl ? (
          <Text className="text-center font-body text-note text-muted">{done.labelOnComputer}</Text>
        ) : null}
        {isWebLink(parcel.trackingUrl) ? (
          <PillButton label={done.track} tone="light" onPress={handleTrack} />
        ) : null}
        <PillButton label={done.back} tone="light" onPress={onDone} />
      </View>
      <PickupSheet group={sheet} shipmentIds={[parcel.id]} onClose={() => setSheet(null)} />
    </TrayCard>
  )
}
