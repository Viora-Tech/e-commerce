import { useState } from 'react'
import { Text, View } from 'react-native'
import { shipHi } from '@/data/hi/ship'
import { shipCopy } from '@/data/ship'
import { useBookParcel } from '@/hooks/use-book-parcel'
import { usePackSerials } from '@/hooks/use-pack-serials'
import { parcelKey, useShipForm } from '@/hooks/use-ship-form'
import { errorMessage } from '@/lib/auth-api'
import { fill, useCopy } from '@/lib/copy'
import { money } from '@/lib/format'
import { bookingInput, rowPrice } from '@/lib/ship-flow'
import type { BookedParcel, DraftOrder, ShipmentDraft } from '@/lib/shipment-types'
import Eyebrow from './eyebrow'
import PackSerialsCard from './pack-serials-card'
import PageHeader from './page-header'
import PillButton from './pill-button'
import Screen from './screen'
import SegmentedTabs from './segmented-tabs'
import ShipConfirmSheet from './ship-confirm-sheet'
import ShipCouriers from './ship-couriers'
import ShipPackageCard from './ship-package-card'
import StaggerItem from './stagger-item'
import SwitchRow from './switch-row'
import TrayCard from './tray-card'

type ShipFormProps = {
  draft: ShipmentDraft
  order: DraftOrder
  /** The order's latest shipment before booking, to tell a new one after a lost answer. */
  beforeShipmentId: string | null
  onBooked: (parcel: BookedParcel, askedFor: string) => void
}

/** Create shipment: the package, the couriers with prices, then Book behind a confirm sheet. */
export default function ShipForm({ draft, order, beforeShipmentId, onBooked }: ShipFormProps) {
  // Hooks
  const copy = useCopy(shipCopy, shipHi)
  const ship = useShipForm(draft, order)
  const serials = usePackSerials(order.orderId, ship.parcel.id)
  const [confirming, setConfirming] = useState(false)
  const booking = useBookParcel(order.orderId, beforeShipmentId, (done) => {
    setConfirming(false)
    serials.booked()
    onBooked(done, ship.row?.providerLabel ?? '')
  })

  // Event handlers
  const handleOpenConfirm = () => {
    booking.clear()
    setConfirming(true)
  }
  const handleBook = () => {
    const { row, parsed, parcel, insured } = ship
    if (!row || !parsed) return
    const input = bookingInput(order, parcel, parsed, row, insured)
    booking.book({ ...input, serials: serials.lines })
  }

  // Render logic
  const { parcels, parcel, form, parsed, sized, cod, quote, insured, row } = ship
  const price = row ? rowPrice(row, insured) : null
  const label = price === null ? copy.bookNoPrice : fill(copy.book, { price: money(price) })
  const address = [order.line1, order.line2, order.city, order.stateCode, order.pincode]
    .filter(Boolean)
    .join(', ')

  return (
    <Screen
      withTabBar={false}
      header={
        <PageHeader
          back
          eyebrow={fill(copy.eyebrow, { n: order.orderNumber })}
          title={copy.title}
        />
      }
      footer={
        <View className="gap-2 pt-2">
          {sized && !parsed ? (
            <Text className="text-center font-body text-note text-bad">{copy.codMissing}</Text>
          ) : null}
          <PillButton
            label={label}
            arrow
            haptic
            disabled={!row || !parsed}
            onPress={handleOpenConfirm}
          />
        </View>
      }
    >
      <TrayCard gapClass="gap-1.5">
        <Eyebrow>{copy.to}</Eyebrow>
        <Text className="font-body-medium text-row text-ink">{order.customerName}</Text>
        <Text className="font-body text-note text-muted">{address}</Text>
      </TrayCard>
      {parcels.length > 1 ? (
        <SegmentedTabs
          options={parcels.map((p) => ({
            value: parcelKey(p),
            label: fill(copy.parcelN, { n: p.position }),
          }))}
          value={parcelKey(parcel)}
          onChange={ship.openParcel}
        />
      ) : null}
      <PackSerialsCard serials={serials} orderId={order.orderId} parcelId={parcel.id} />
      {/* Keyed by the parcel: another parcel's box and couriers come in again, as on a tab. */}
      <StaggerItem key={parcelKey(parcel)} index={0}>
        <ShipPackageCard
          draft={draft}
          parcel={parcel}
          form={form}
          cod={cod}
          onChange={ship.change}
        />
      </StaggerItem>
      <TrayCard>
        <SwitchRow
          label={copy.insurance}
          body={copy.insuranceBody}
          value={insured}
          onChange={ship.insure}
        />
      </TrayCard>
      <ShipCouriers
        key={parcelKey(parcel)}
        incomplete={!sized}
        loading={ship.pricing}
        failed={quote.isError}
        error={errorMessage(quote.error)}
        checkout={quote.data?.checkout}
        rows={ship.rows}
        picked={row?.optionKey ?? null}
        insured={insured}
        onPick={ship.pick}
        onRetry={() => quote.refetch()}
      />
      {row && parsed ? (
        <ShipConfirmSheet
          open={confirming}
          order={order}
          parcel={parcel}
          parsed={parsed}
          row={row}
          insured={insured}
          withoutSerial={serials.left}
          busy={booking.busy}
          problem={booking.problem}
          onBook={handleBook}
          onCheck={booking.check}
          onClose={() => setConfirming(false)}
        />
      ) : null}
    </Screen>
  )
}
