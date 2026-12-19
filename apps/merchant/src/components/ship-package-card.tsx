import { Text, View } from 'react-native'
import { shipHi } from '@/data/hi/ship'
import { shipCopy } from '@/data/ship'
import { fill, useCopy } from '@/lib/copy'
import { CUSTOM_BOX, notInStock, type PackageForm, PRODUCT_BOX, withBox } from '@/lib/ship-flow'
import type { DraftParcel, ShipmentDraft } from '@/lib/shipment-types'
import Eyebrow from './eyebrow'
import SegmentedTabs from './segmented-tabs'
import TextField from './text-field'
import TrayCard from './tray-card'

type ShipPackageCardProps = {
  draft: ShipmentDraft
  parcel: DraftParcel
  form: PackageForm
  cod: boolean
  onChange: (form: PackageForm) => void
}

/** What is in the parcel, its weight and box, and the cash to collect on a COD order. */
export default function ShipPackageCard({
  draft,
  parcel,
  form,
  cod,
  onChange,
}: ShipPackageCardProps) {
  // Hooks
  const copy = useCopy(shipCopy, shipHi)

  // Event handlers
  const handleBox = (boxId: string) => onChange(withBox(form, boxId, parcel, draft.boxes))
  // A size typed by hand is no longer one of the saved boxes.
  const handleSide = (side: 'length' | 'width' | 'height') => (value: string) =>
    onChange({ ...form, [side]: value, boxId: CUSTOM_BOX })

  // Render logic
  const waiting = notInStock(parcel)
  const place = draft.pickupPlaces.find((p) => p.id === parcel.pickupLocationId)
  const boxes = [
    ...(parcel.dimensionsCm ? [{ value: PRODUCT_BOX, label: copy.productBox }] : []),
    ...draft.boxes.map((b) => ({ value: b.id, label: b.name })),
    { value: CUSTOM_BOX, label: copy.ownSize },
  ]

  return (
    <TrayCard gapClass="gap-4">
      <Eyebrow>{copy.package}</Eyebrow>
      <View className="gap-1">
        {parcel.lines.map((l) => (
          <View key={l.id} className="flex-row gap-3">
            <Text numberOfLines={2} className="min-w-0 flex-1 font-body text-body text-ink">
              {l.title}
            </Text>
            <Text className="font-body-medium text-body text-muted">× {l.quantity}</Text>
          </View>
        ))}
        <Text className="pt-1 font-body text-note text-muted">
          {fill(copy.pickupFrom, { place: place?.name ?? copy.storeAddress })}
        </Text>
      </View>
      {waiting.length > 0 ? (
        <View className="rounded-tile bg-warn-soft px-3.5 py-3">
          <Text className="font-body-medium text-note text-warn-ink">
            {fill(copy.stockWarning, { items: waiting.join(', ') })}
          </Text>
        </View>
      ) : null}
      <TextField
        label={copy.weight}
        value={form.weightGrams}
        keyboardType="number-pad"
        maxLength={6}
        onChangeText={(weightGrams) => onChange({ ...form, weightGrams })}
      />
      <View className="gap-2">
        <Text className="font-body-medium text-note text-ink">{copy.box}</Text>
        <SegmentedTabs options={boxes} value={form.boxId} onChange={handleBox} />
      </View>
      <View className="flex-row gap-2">
        {(['length', 'width', 'height'] as const).map((side) => (
          <View key={side} className="min-w-0 flex-1">
            <TextField
              label={copy[side]}
              value={form[side]}
              keyboardType="decimal-pad"
              maxLength={5}
              onChangeText={handleSide(side)}
            />
          </View>
        ))}
      </View>
      {cod ? (
        <TextField
          label={copy.cod}
          value={form.codAmount}
          keyboardType="decimal-pad"
          maxLength={10}
          onChangeText={(codAmount) => onChange({ ...form, codAmount })}
        />
      ) : null}
    </TrayCard>
  )
}
