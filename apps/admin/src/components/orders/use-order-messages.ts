'use client'

import { toast } from 'sonner'
import { orderDetailContent } from '@/data/order-detail'
import { ordersContent } from '@/data/orders'
import { useCopy } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'
import type { SendChannel } from './reminder-channel-picker'
import type { CustomMessage } from './send-message-dialog'

/** The hand-sent messages the order page reviews first in its "Review email" dialog. */
export type ReviewedMessage =
  | 'balance_request'
  | 'payment_reminder'
  | 'order_link'
  | 'cod_pay_online'
  | 'order_placed'

/**
 * The order page's hand-sent messages (balance request, payment reminder, order link, ask to pay
 * online, resend order confirmation), each
 * toasted and followed by `onSent`. `setBusy` is the page's own busy flag, so the page's buttons
 * wait for a send too.
 */
export function useOrderMessages(
  orderId: string,
  setBusy: (busy: boolean) => void,
  onSent: () => void,
) {
  const copy = useCopy(orderDetailContent)
  const listCopy = useCopy(ordersContent)

  const send = async (run: () => Promise<unknown>, done: string) => {
    setBusy(true)
    try {
      await run()
      toast.success(done)
      onSent()
    } catch (err) {
      toast.error(errorText(err, listCopy.bulk.failed))
    } finally {
      setBusy(false)
    }
  }

  const messages = {
    requestBalance: (custom?: CustomMessage) =>
      send(
        () => api.orders.requestBalance({ orderId, custom }),
        copy.payment.preorder.requestedToast,
      ),
    sendReminder: (custom?: CustomMessage, channel?: SendChannel) =>
      send(
        () => api.orders.sendPaymentReminder({ orderId, custom, channel }),
        copy.payment.transfer.sentToast,
      ),
    sendOrderLink: (custom?: CustomMessage) =>
      send(() => api.orders.sendOrderLink({ orderId, custom }), copy.actions.orderLinkSent),
    askPayOnline: (custom?: CustomMessage) =>
      send(() => api.orders.requestOnlinePayment({ orderId, custom }), copy.actions.payOnlineSent),
    resendConfirmation: (custom?: CustomMessage) =>
      send(
        () => api.orders.resendConfirmation({ id: orderId, custom }),
        copy.actions.confirmationResent,
      ),
  }
  const byTemplate: Record<
    ReviewedMessage,
    (custom?: CustomMessage, channel?: SendChannel) => Promise<void>
  > = {
    balance_request: messages.requestBalance,
    payment_reminder: messages.sendReminder,
    order_link: messages.sendOrderLink,
    cod_pay_online: messages.askPayOnline,
    order_placed: messages.resendConfirmation,
  }
  return {
    ...messages,
    /** The send behind the "Review email" dialog open for this message. */
    forTemplate: (template: ReviewedMessage | null) => byTemplate[template ?? 'payment_reminder'],
  }
}
