import { returnDetailQuery } from '@spa/lib/orders-area-queries'
import NotFoundPage from '@spa/pages/not-found-page'
import { useSuspenseQuery } from '@tanstack/react-query'
import { useParams } from '@tanstack/react-router'
import ExchangeView from '@/components/returns/exchange-view'
import ReturnView from '@/components/returns/return-view'
import WarrantyView from '@/components/returns/warranty-view'

/** One return, exchange or warranty claim, by its kind. */
export default function ReturnDetailPage() {
  // Hooks
  const { id } = useParams({ from: '/_admin/orders/returns/$id' })
  const { data } = useSuspenseQuery(returnDetailQuery(id))

  // Early returns
  if (!data.detail) return <NotFoundPage />
  if (data.more?.exchange)
    return <ExchangeView detail={data.detail} more={data.more} exchange={data.more.exchange} />
  if (data.more?.warranty)
    return <WarrantyView detail={data.detail} more={data.more} warranty={data.more.warranty} />

  // Render logic
  return <ReturnView detail={data.detail} />
}
