import type { CreateShipmentInput } from './types'

/**
 * The order id an aggregator (RapidShyp, Shiprocket) is sent: the order number merchants search
 * for in its panel (`2471`), not our internal UUID. A later booking of the same order gets a
 * suffix, the first one `-1` (`2471-1`, `2471-2`; owner, 12 Dec 2026), since the courier refuses
 * a second order with an id it has, even a cancelled one. Before 12 Dec the first suffix was `-2`
 * (`2576-2`); ids already stored stay as they are, and `usedOrderRefs` (the ids this order's
 * earlier shipments went under) are never sent again. `skip` moves past ids the courier already
 * holds (its "order id already exists" refusal).
 */
export function courierOrderRef(
  input: Pick<CreateShipmentInput, 'orderNumber' | 'shipmentNumber' | 'usedOrderRefs'>,
  skip = 0,
): string {
  const used = new Set(input.usedOrderRefs ?? [])
  let left = Math.max(0, Math.floor(skip))
  for (let n = Math.max(1, Math.floor(input.shipmentNumber ?? 1)); ; n += 1) {
    const ref = n === 1 ? String(input.orderNumber) : `${input.orderNumber}-${n - 1}`
    if (used.has(ref)) continue
    if (left === 0) return ref
    left -= 1
  }
}
