import { createFileRoute } from '@tanstack/react-router'
import ShipmentsWorkspace from '@/components/shipments/shipments-workspace'
import { shipmentsContent } from '@/data/shipments'

export const Route = createFileRoute('/_admin/orders/shipments/')({
  head: () => ({ meta: [{ title: shipmentsContent.title }] }),
  component: ShipmentsWorkspace,
})
