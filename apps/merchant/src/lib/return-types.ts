import type { ApiClient } from '@commerce/api/client'

/** Answer types of the Returns screens, read off the admin API's router. */
export type ReturnListItem = Awaited<ReturnType<ApiClient['returns']['list']>>['items'][number]
export type ReturnsListInput = Parameters<ApiClient['returns']['list']>[0]
export type ReturnDetail = NonNullable<Awaited<ReturnType<ApiClient['returns']['get']>>>
/** What an exchange or a warranty claim adds: the swap, its rules and the new order. */
export type AftercareDetail = NonNullable<Awaited<ReturnType<ApiClient['aftercare']['get']>>>
export type ReturnPickup = Parameters<ApiClient['returns']['approve']>[0]['pickup']
export type ReturnCondition = Parameters<ApiClient['returns']['receive']>[0]['condition']
export type HandMethod = NonNullable<Parameters<ApiClient['returns']['refund']>[0]['method']>
