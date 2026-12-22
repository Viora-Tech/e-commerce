/** SOURCE OF TRUTH: claim thread routes — WHAT: the Messages card on a warranty claim (Orders → Returns → the claim): read the thread, write to the customer, mark their replies read / WHY: the customer's side goes through the storefront, which checks the claim is theirs; here the team's permissions decide */
import {
  CLAIM_MESSAGE_MAX,
  claimThread,
  markClaimRead,
  permissions,
  sendClaimMessage,
} from '@commerce/core'
import type { StoreTx } from '@commerce/db'
import { z } from 'zod'
import { can } from '../procedures'
import { refuseKindly } from '../services/aftercare.service'

const byClaim = z.object({ claimId: z.uuid() })
const storeOf = (context: { tx: StoreTx; scope: { storeId: string } }) => ({
  tx: context.tx,
  storeId: context.scope.storeId,
})

export const claimMessagesRouter = {
  /** The thread, oldest first, with the claim's status changes between the messages. */
  list: can(permissions.ORDERS_READ)
    .input(byClaim)
    .handler(({ context, input }) =>
      refuseKindly(() => claimThread(storeOf(context), input.claimId, { side: 'shop' })),
    ),

  /** Write to the customer; they get an email with the message and a link to the claim. */
  send: can(permissions.ORDERS_WRITE)
    .input(byClaim.extend({ body: z.string().trim().min(1).max(CLAIM_MESSAGE_MAX) }))
    .handler(({ context, input }) =>
      refuseKindly(() =>
        sendClaimMessage(storeOf(context), input.claimId, {
          side: 'shop',
          staffUserId: context.session.user.id,
          body: input.body,
        }),
      ),
    ),

  /** The team saw the customer's replies: the dot in Orders → Returns goes away. */
  markRead: can(permissions.ORDERS_READ)
    .input(byClaim)
    .handler(({ context, input }) =>
      refuseKindly(() => markClaimRead(storeOf(context), input.claimId, { side: 'shop' })),
    ),
}
