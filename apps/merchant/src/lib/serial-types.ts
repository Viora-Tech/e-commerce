import type { ApiClient } from '@commerce/api/client'

/** The serial number answers the app reads, straight off the admin API's router. */
export type SerialUnit = Awaited<ReturnType<ApiClient['serials']['get']>>
export type SerialRow = Awaited<ReturnType<ApiClient['serials']['find']>>[number]
export type TrackedVariant = Awaited<ReturnType<ApiClient['serials']['listProducts']>>[number]
export type PackingItem = Awaited<ReturnType<ApiClient['serials']['getForOrder']>>['items'][number]
export type PackScan = Awaited<ReturnType<ApiClient['serials']['checkPackScan']>>
export type AddedSerials = Awaited<ReturnType<ApiClient['serials']['add']>>
export type PurchaseOrder = Awaited<ReturnType<ApiClient['purchaseOrders']['get']>>
export type PurchaseLine = PurchaseOrder['lines'][number]
export type PurchaseOrderItem = Awaited<
  ReturnType<ApiClient['purchaseOrders']['list']>
>['rows'][number]
export type Receipt = Awaited<ReturnType<ApiClient['purchaseOrders']['receive']>>
export type PackingOrder = Awaited<ReturnType<ApiClient['serials']['getForOrder']>>['order']
