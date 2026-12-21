/** SOURCE OF TRUTH: ShipGlobal's booking refusals — WHAT: the sentence and the machine-readable step (`CourierErrorDetail`) for each way a ShipGlobal booking stops halfway / WHY: a shop owner must know which order is saved, whether money left the wallet and what the next click does; the admin words the same steps in Hindi (apps/admin data/saved-courier-order.ts) / WHERE: booking.ts */
import { CourierError, type CourierErrorKind, type SavedOrderStep } from '@commerce/shipping'
import type { AnswerShape } from './tracking-number'

const ID = 'shipglobal'
/** Where a number booked elsewhere is typed in the admin (Create shipment › Ship it yourself). */
const OWN_NUMBER = 'enter its tracking number here with "Ship it yourself"'

const quoted = (said: string) => (said ? ` ShipGlobal said: "${said}".` : '')

const SAVED: Record<SavedOrderStep, (number: string, said: string) => string> = {
  add_money: (n, said) =>
    `Your order is saved at ShipGlobal as ${n}, but there is not enough money in your ShipGlobal wallet to pay for it. Add money to your ShipGlobal wallet, then click Create shipment again here: it pays for this same order.${quoted(said)}`,
  label_refused: (n, said) =>
    `Your order is saved at ShipGlobal as ${n}, but ShipGlobal did not make its label, so nothing was paid.${quoted(said)} Fix that, then click Create shipment again here: it continues this same order. If you already paid for ${n} on ShipGlobal, ${OWN_NUMBER}.`,
  unclear: (n) =>
    `Your order is saved at ShipGlobal as ${n}, but ShipGlobal did not answer when we asked to pay for it, so we can't tell if money was taken. Look at ${n} on ShipGlobal. If it is paid, ${OWN_NUMBER}. If it is not, click Create shipment again here and we check it once more.`,
  will_replace: (n) =>
    `We still can't tell if ${n} is paid on ShipGlobal, so we did not pay again. If it is paid, ${OWN_NUMBER}. If it is not, click Create shipment again here: we cancel ${n} (ShipGlobal gives back any money it took) and make a new order.`,
  paid_before: (n) =>
    `ShipGlobal already has this parcel as ${n}, paid with the details from before your change. To send it like that, ${OWN_NUMBER}. To use the new details, click Create shipment again here: we cancel ${n} (ShipGlobal gives the money back) and make a new order.`,
  on_its_way: (n) =>
    `ShipGlobal already has this parcel on its way as ${n}, with the details from before your change, so we did not book it again. To save it on this order, ${OWN_NUMBER}.`,
  not_cancelled: (n, said) =>
    `ShipGlobal still has this parcel saved as ${n}, and did not cancel it, so we did not add another one.${quoted(said)} Cancel ${n} on ShipGlobal, then click Create shipment again here.`,
}

export function savedOrderError(
  step: SavedOrderStep,
  number: string,
  options: { said?: string; cause?: unknown } = {},
): CourierError {
  const said = options.said ?? ''
  const kind: CourierErrorKind =
    step === 'unclear' || step === 'will_replace' ? 'bad_response' : 'rejected'
  return new CourierError(kind, ID, SAVED[step](number, said), {
    cause: options.cause,
    detail: { code: 'saved_order', step, number, ...(said ? { said } : {}) },
  })
}

/** order/add refused: ShipGlobal has an order with this invoice number or reference already. */
export function orderExistsError(
  invoice: string,
  said: string,
  replaced: string | null,
  cause: unknown,
): CourierError {
  const message = replaced
    ? `The earlier order ${replaced} was cancelled on ShipGlobal, but ShipGlobal does not take a new one with the same invoice number (${invoice}).${quoted(said)} Make the order in your ShipGlobal panel, then ${OWN_NUMBER}.`
    : `This order (invoice ${invoice}) is already in your ShipGlobal panel, so it was not added again.${quoted(said)} Pay for it there, then ${OWN_NUMBER}.`
  return new CourierError('rejected', ID, message, {
    cause,
    detail: { code: 'order_exists', invoice, said, ...(replaced ? { replaced } : {}) },
  })
}

/** order/add answered, with no number we can find in it. */
export function noNumberError(invoice: string, shape: AnswerShape): CourierError {
  const id = shape.orderId ? ` Its order id there: ${shape.orderId}.` : ''
  return new CourierError(
    'bad_response',
    ID,
    `ShipGlobal took the order (invoice ${invoice}) but sent back no tracking number we can read.${quoted(shape.said)}${id} Don't book it here again. Open your ShipGlobal panel, pay for the order there, then ${OWN_NUMBER}. For support: the answer had ${shape.fields || 'nothing in it'}.`,
    {
      detail: {
        code: 'no_number',
        invoice,
        fields: shape.fields,
        ...(shape.said ? { said: shape.said } : {}),
        ...(shape.orderId ? { orderId: shape.orderId } : {}),
      },
    },
  )
}

/** order/add never answered properly: the order may or may not be there. */
export function maybeSavedError(invoice: string, cause: unknown): CourierError {
  return new CourierError(
    'bad_response',
    ID,
    `ShipGlobal did not answer properly, so we can't tell if it saved the order. Look for invoice ${invoice} in your ShipGlobal panel before you click Create shipment again. If it is there, pay for it there and ${OWN_NUMBER}.`,
    { cause, detail: { code: 'maybe_saved', invoice } },
  )
}
