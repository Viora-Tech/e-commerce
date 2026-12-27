import { createFileRoute } from '@tanstack/react-router'
import { createElement } from 'react'
import Pending from '@/app/(admin)/stock/inbound-shipments/new/loading'
import ShipmentForm from '@/components/inbound-shipments/shipment-form'
import { inboundShipmentFormContent } from '@/data/purchasing'

export const Route = createFileRoute('/_admin/stock/inbound-shipments/new/')({
  head: () => ({ meta: [{ title: inboundShipmentFormContent.newTitle }] }),
  pendingComponent: Pending,
  component: () => createElement(ShipmentForm, { shipment: null, costs: null, aiReading: false }),
})
