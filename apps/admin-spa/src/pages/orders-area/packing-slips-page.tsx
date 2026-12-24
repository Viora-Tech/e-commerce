import { packingSlipsQuery } from '@spa/lib/orders-area-queries'
import { useSuspenseQuery } from '@tanstack/react-query'
import { useSearch } from '@tanstack/react-router'
import PackingSlipsView from '@/components/orders/packing-slips-view'

/** Print packing slips (or another document) for the orders in `?ids=`. */
export default function PackingSlipsPage() {
  // Hooks
  const { ids, doc } = useSearch({ from: '/_admin/orders/packing-slips' })
  const { data } = useSuspenseQuery(packingSlipsQuery(ids ?? '', doc))

  // Render logic
  return (
    <PackingSlipsView
      kind={data.kind}
      orders={data.orders}
      html={data.html}
      store={data.store}
      gstApp={data.gstApp}
      failed={data.failed}
    />
  )
}
