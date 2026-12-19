'use client'

import DataCard from '@/components/layout/data-card'
import KeyValueList from '@/components/layout/key-value-list'
import StatusLabel from '@/components/status/status-label'
import { serialsContent, serialUnitContent } from '@/data/serials'
import { useCopy, useFormat } from '@/hooks/use-copy'
import { courierName } from '@/lib/order-list-filters'
import { routes } from '@/lib/routes'
import { warrantyWords } from '@/lib/serial-warranty'
import type { SerialUnit } from './serial-unit-page'

type SerialUnitSideProps = { unit: SerialUnit }

/** The unit's warranty in plain words, where it came from and the parcel it went out in. */
export default function SerialUnitSide({ unit }: SerialUnitSideProps) {
  // Hooks
  const copy = useCopy(serialUnitContent)
  const list = useCopy(serialsContent)
  const fmt = useFormat()

  // Render logic
  const { warranty, cameInWith, supplier, shipment } = unit
  const words = warrantyWords(warranty, list.warranty, fmt)
  const counted =
    warranty.startsAt && (warranty.state === 'covered' || warranty.state === 'ended')
      ? warranty.startFrom === 'delivered'
        ? copy.warranty.fromDelivery(fmt.date(warranty.startsAt))
        : copy.warranty.fromOrder(fmt.date(warranty.startsAt))
      : null
  const lines = [
    words.note,
    counted,
    warranty.state === 'none' ? copy.warranty.noneNote : null,
  ].filter((l) => l !== null)

  return (
    <>
      <DataCard title={copy.warranty.title} bodyClassName="flex flex-col gap-1">
        <p className="text-body-strong text-ink-strong">{words.text}</p>
        {lines.map((l) => (
          <p key={l} className="text-caption text-muted-foreground">
            {l}
          </p>
        ))}
      </DataCard>
      <DataCard title={copy.source.title}>
        {cameInWith ? (
          <KeyValueList
            rows={[
              {
                label: copy.source.purchaseOrder,
                value: list.purchaseOrder(cameInWith.number),
                href: routes.stock.purchaseOrder(cameInWith.purchaseOrderId),
              },
              {
                label: copy.source.supplier,
                value: supplier?.name,
                ...(supplier?.id ? { href: routes.stock.supplier(supplier.id) } : {}),
                hidden: !supplier,
              },
              {
                label: copy.source.received,
                value: fmt.date(cameInWith.receivedAt ?? unit.addedAt),
              },
            ]}
          />
        ) : (
          <>
            <p className="text-body">{copy.source.byHand}</p>
            <p className="text-caption text-muted-foreground">
              {copy.addedOn(fmt.date(unit.addedAt))}
            </p>
          </>
        )}
      </DataCard>
      {shipment ? (
        <DataCard title={copy.shipment.title}>
          <KeyValueList
            rows={[
              {
                label: copy.shipment.courier,
                value: shipment.carrier ?? courierName(shipment.provider),
              },
              {
                label: copy.shipment.waybill,
                value: shipment.waybill,
                copy: true,
                ...(shipment.trackingUrl ? { href: shipment.trackingUrl } : {}),
              },
              {
                label: copy.shipment.status,
                value: <StatusLabel kind="shipment" value={shipment.status} />,
              },
              {
                label: copy.shipment.delivered,
                value: shipment.deliveredAt ? fmt.date(shipment.deliveredAt) : null,
                hidden: !shipment.deliveredAt,
              },
            ]}
          />
        </DataCard>
      ) : unit.order ? (
        <DataCard title={copy.shipment.title}>
          <p className="text-body text-muted-foreground">{copy.shipment.none}</p>
        </DataCard>
      ) : null}
    </>
  )
}
