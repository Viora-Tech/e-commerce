import type { ApiClient } from '@commerce/api/client'

/** Answer types read straight off the admin API's router, so they never drift. */
export type OrderListPage = Awaited<ReturnType<ApiClient['orders']['list']>>
export type OrderListItem = OrderListPage['items'][number]
export type OrderDetail = NonNullable<Awaited<ReturnType<ApiClient['orders']['get']>>>
export type DashboardSummary = Awaited<ReturnType<ApiClient['dashboard']['summary']>>
export type OrdersListInput = Parameters<ApiClient['orders']['list']>[0]
export type ProductListPage = Awaited<ReturnType<ApiClient['products']['list']>>
export type ProductListItem = ProductListPage['items'][number]
export type ProductsListInput = Parameters<ApiClient['products']['list']>[0]
export type ProductDetail = NonNullable<Awaited<ReturnType<ApiClient['products']['get']>>>
export type ProductVariant = ProductDetail['variants'][number]
export type CodeMatch = Awaited<ReturnType<ApiClient['inventory']['findByCode']>>[number]
