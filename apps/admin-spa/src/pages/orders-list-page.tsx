import { ordersListQuery } from '@spa/lib/orders-queries'
import { useSuspenseQuery } from '@tanstack/react-query'
import { useLocation } from '@tanstack/react-router'
import { useState } from 'react'
import OrdersPage from '@/app/(admin)/orders/orders-page'
import type { SearchParams } from '@/lib/list-query'

/**
 * The Orders list: the Next page's client component, unchanged, fed by the route loader's
 * first read. The address it opened on is kept (like a server render's props): later tab and
 * filter changes are fetched by the list itself, and a refresh re-reads this first page's
 * counts and summary.
 */
export default function OrdersListPage() {
  // Hooks
  const opened = useLocation({ select: (l) => l.search as SearchParams })
  const [search] = useState(opened)
  const { data } = useSuspenseQuery(ordersListQuery(search))

  // Render logic
  return <OrdersPage initial={data} />
}
