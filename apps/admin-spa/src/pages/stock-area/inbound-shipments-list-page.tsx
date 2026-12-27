import { inboundShipmentsQuery } from '@spa/lib/stock-queries'
import { useOpenedSearch } from '@spa/lib/use-opened-search'
import { useSuspenseQuery } from '@tanstack/react-query'
import InboundShipmentsPage from '@/app/(admin)/stock/inbound-shipments/inbound-shipments-page'

/** Inbound shipments: the Next page's client component, unchanged, fed by the loader's first read. */
export default function InboundShipmentsListPage() {
  // Hooks
  const search = useOpenedSearch()
  const { data } = useSuspenseQuery(inboundShipmentsQuery(search))

  // Render logic
  return <InboundShipmentsPage initial={data} />
}
