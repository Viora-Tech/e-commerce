import type { ShipmentListItem } from '@/lib/shipment-types'
import Divider from './divider'
import ShipmentRow from './shipment-row'
import StaggerItem from './stagger-item'
import TrayCard from './tray-card'

type ShipmentListProps = { items: ShipmentListItem[] }

/** Parcels in one card, coming in one after another. */
export default function ShipmentList({ items }: ShipmentListProps) {
  return (
    <TrayCard inset="list">
      {items.map((s, i) => (
        <StaggerItem key={s.id} index={i}>
          {i > 0 ? <Divider inset /> : null}
          <ShipmentRow shipment={s} />
        </StaggerItem>
      ))}
    </TrayCard>
  )
}
