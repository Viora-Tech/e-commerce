import { toast } from 'sonner'
import type { pastOrderCostsContent } from '@/data/purchasing'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'

export type PastOrdersOwner = { purchaseOrderId: string } | { inboundShipmentId: string }

/**
 * After a save the merchant ticked "Also update the cost on orders already sold" for: give the
 * landed cost to sold lines and show "Updated cost on N sold order lines". The save itself
 * already went through, so a failure here only shows its own message.
 */
export async function updatePastOrders(
  owner: PastOrdersOwner,
  copy: typeof pastOrderCostsContent,
): Promise<void> {
  try {
    const { lines } = await api.purchaseOrders.updatePastOrderCosts(owner)
    toast.success(copy.done(lines))
  } catch (err) {
    toast.error(errorText(err, copy.failed))
  }
}
