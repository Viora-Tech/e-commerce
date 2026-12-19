import { Fragment } from 'react'
import { Text, View } from 'react-native'
import { shipHi } from '@/data/hi/ship'
import { shipCopy } from '@/data/ship'
import { fill, useCopy } from '@/lib/copy'
import type { CourierRow, ParcelQuote } from '@/lib/shipment-types'
import Divider from './divider'
import ErrorCard from './error-card'
import Eyebrow from './eyebrow'
import ShipCourierRow from './ship-courier-row'
import SkeletonRows from './skeleton-rows'
import StaggerItem from './stagger-item'
import TrayCard from './tray-card'

type ShipCouriersProps = {
  /** The package has no weight or only half a box size yet. */
  incomplete: boolean
  loading: boolean
  failed: boolean
  error: string | null
  checkout: ParcelQuote['checkout'] | undefined
  rows: CourierRow[]
  picked: string | null
  insured: boolean
  onPick: (optionKey: string) => void
  onRetry: () => void
}

/** The couriers that can take this parcel with their prices, the shopper's own choice first. */
export default function ShipCouriers({
  incomplete,
  loading,
  failed,
  error,
  checkout,
  rows,
  picked,
  insured,
  onPick,
  onRetry,
}: ShipCouriersProps) {
  // Hooks
  const copy = useCopy(shipCopy, shipHi)

  // Render logic
  const gone = !loading && checkout?.problem ? checkout : null

  return (
    <View className="gap-2.5">
      <View className="px-3">
        <Eyebrow>{copy.couriers}</Eyebrow>
      </View>
      {gone ? (
        <View className="rounded-tile bg-warn-soft px-3.5 py-3">
          <Text className="font-body-medium text-note text-warn-ink">
            {fill(copy.routeGone, {
              route: [gone.carrier, gone.serviceLabel].filter(Boolean).join(' '),
            })}
          </Text>
        </View>
      ) : null}
      {incomplete ? (
        <TrayCard>
          <Text className="font-body text-body text-muted">{copy.packageMissing}</Text>
        </TrayCard>
      ) : loading ? (
        <>
          <Text className="px-3 font-body text-note text-muted">{copy.asking}</Text>
          <SkeletonRows rows={3} />
        </>
      ) : failed ? (
        <ErrorCard message={error} onRetry={onRetry} />
      ) : rows.length === 0 ? (
        <TrayCard>
          <Text className="font-body text-body text-muted">{copy.noneCanTake}</Text>
        </TrayCard>
      ) : (
        <TrayCard inset="list">
          <View accessibilityRole="radiogroup">
            {rows.map((row, i) => (
              <Fragment key={row.optionKey}>
                {i > 0 ? <Divider inset /> : null}
                <StaggerItem index={i}>
                  <ShipCourierRow
                    row={row}
                    insured={insured}
                    on={row.optionKey === picked}
                    onPick={() => onPick(row.optionKey)}
                  />
                </StaggerItem>
              </Fragment>
            ))}
          </View>
        </TrayCard>
      )}
    </View>
  )
}
