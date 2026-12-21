import type { ApiClient } from '@commerce/api/client'

/** Answer types of the draft order screens, read off the admin API's router. */
export type DraftDetail = NonNullable<Awaited<ReturnType<ApiClient['orders']['getDraft']>>>
export type DraftInput = Parameters<ApiClient['orders']['saveDraft']>[0]['draft']
export type CodeCheck = Awaited<ReturnType<ApiClient['orders']['checkDraftDiscount']>>
export type CodeRefusal = Extract<CodeCheck, { ok: false }>['reason']
export type ShippingQuote = Awaited<ReturnType<ApiClient['orders']['quoteDraftShipping']>>
export type ShippingRate = Extract<ShippingQuote, { kind: 'rates' }>['options'][number]
export type PaidWith = NonNullable<Parameters<ApiClient['orders']['collectPayment']>[0]['paidWith']>
