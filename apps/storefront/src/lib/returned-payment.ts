/** Query flags on the order page from a gateway's return (`/checkout/return/<provider>`). */

/** Came back unpaid on a return the gateway did not sign: on to checkout, once the page knows them. */
export const BACK_QUERY = 'back'
/** The gateway signed it as paid, and its own records have not caught up yet. */
export const WAIT_QUERY = 'wait'
