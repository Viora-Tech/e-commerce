import { useSearch } from '@tanstack/react-router'
import CreateClaimPage from '@/components/returns/create-claim-page'

/** New warranty claim; `?order=&variant=&serial=` starts it on an order's item. */
export default function NewClaimPage() {
  // Hooks
  const { order, variant, serial } = useSearch({ from: '/_admin/orders/returns/new-claim' })

  // Render logic
  return (
    <CreateClaimPage
      start={order ? { orderId: order, variantId: variant ?? null, serial: serial ?? '' } : null}
    />
  )
}
