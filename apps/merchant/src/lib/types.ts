import type { ApiClient } from '@commerce/api/client'

/** Answer types read straight off the admin API's router, so they never drift. */
export type OrderListPage = Awaited<ReturnType<ApiClient['orders']['list']>>
export type OrderListItem = OrderListPage['items'][number]
export type OrderDetail = NonNullable<Awaited<ReturnType<ApiClient['orders']['get']>>>
export type DashboardSummary = Awaited<ReturnType<ApiClient['dashboard']['summary']>>
export type OrdersListInput = Parameters<ApiClient['orders']['list']>[0]
