import type { ShippingProvider } from './types'

/**
 * Couriers in the store's list that can take a pending order (those with `pushOrder`): the order
 * push job sends them new orders in advance. Shiprocket only: RapidShyp dropped `pushOrder` on
 * 8 Dec 2026, because its pushed orders went as a 10 cm cube and its Update Order refused every
 * later package change, so booking there now creates the order with the real package.
 */
export const pushCouriers = (providers: readonly ShippingProvider[]) =>
  providers.filter((p) => typeof p.pushOrder === 'function')
