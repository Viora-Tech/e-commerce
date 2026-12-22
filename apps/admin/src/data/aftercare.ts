import { siteConfig } from '@commerce/config/site'
import type { AftercareStepKey, ExchangeSendWhen } from '@commerce/core/returns'

/** Orders → Returns, when the shop takes exchanges or warranty claims (or has some). */
export const aftercareListContent = {
  nothingToDecide: 'Nothing needs your decision',
  tabsLabel: 'Kind of return',
  tabs: {
    all: 'All',
    return: 'Return',
    exchange: 'Exchange',
    warranty: 'Warranty',
    rto: 'RTO',
  },
  brandClaims: (n: number) => `Brand claims (${n})`,
  createClaim: 'Create claim',
  /** Shown instead of the plain status while something else holds it up. */
  waitingFor: { payment: 'Payment due', brand: 'With the brand' },
  /** The dot beside a claim's number: the customer wrote on its thread and nobody read it yet. */
  newReply: 'New reply from the customer',
  emptyWarranty: 'No warranty claims yet',
  emptyWarrantyBody: {
    on: 'When a customer says an item has stopped working, the claim shows up here.',
    off: 'When a customer says an item has stopped working, the claim shows up here. Turn on warranty claims in Return rules so they can ask online.',
  },
  emptyExchange: 'No exchanges yet',
  emptyExchangeBody: {
    on: 'When a customer asks for another size or colour, the exchange shows up here.',
    off: 'When a customer asks for another size or colour, the exchange shows up here. Turn on exchanges in Return rules so they can ask online.',
  },
} as const

/** The page of one exchange (and what a warranty claim's page shares with it). */
export const exchangeDetailContent = {
  heading: { exchange: 'Exchange', warranty: 'Warranty claim' },
  steps: {
    requested: 'Customer asked',
    offer: 'Customer says yes to the offer',
    approved: 'You approved',
    in_transit: 'On the way back',
    received: 'Arrived with you',
    tested: 'Tested',
    sent: 'New item sent',
    sent_back: 'Sent back to the customer',
    rejected: 'You declined',
    resolved: 'Done',
    cancelled: 'Cancelled',
  } satisfies Record<AftercareStepKey, string>,
  approve: {
    heading: 'Approve or decline this exchange',
    body: (item: string) => `If you approve, ${item} is kept for the customer.`,
    button: 'Approve exchange',
    claimHeading: 'Approve or decline this claim',
    claimBody: 'Look at the problem and the photos, then approve or decline.',
    claimButton: 'Approve claim',
    decline: 'Decline',
  },
  reject: {
    title: 'Decline this exchange',
    confirm: 'Decline exchange',
    claimTitle: 'Decline this claim',
    claimConfirm: 'Decline claim',
    placeholder: 'For example: the item shows water damage, which the warranty does not cover.',
  },
  receive: {
    heading: 'Mark it received when the old item arrives',
    body: {
      arrives: (item: string) =>
        `Check it, then send ${item}. You chose to send the new item after the old one arrives.`,
      picked_up: (item: string) =>
        `You can send ${item} once the courier has picked the old item up.`,
      straight_away: (item: string) => `You can send ${item} now, before the old one arrives.`,
    } satisfies Record<ExchangeSendWhen, (item: string) => string>,
    claimHeading: 'Mark it received when the item arrives',
    claimBody: 'Then test it and choose what the customer gets.',
  },
  send: {
    heading: (item: string) => `Send ${item}`,
    body: 'This makes a free order for the new item. You pack and ship it like any order.',
    button: 'Create the free order',
    done: (n: number) => `Order #${n} made. Open it to ship the new item.`,
  },
  swap: {
    title: 'The swap',
    back: 'Coming back',
    out: 'Going out',
    difference: 'Price difference',
    fee: 'Exchange fee',
    feeFree: 'Free',
    feeDue: 'Not paid yet',
    feePaid: 'Paid',
    feeHint:
      'The customer does not pay this online yet. Take it by UPI or bank transfer, then mark it as paid. The new item waits for it.',
    markPaid: 'Mark as paid',
    waive: 'Remove the fee',
    paidDone: 'Marked as paid.',
    waived: 'Fee removed.',
    held: (item: string, date: string) => `${item} is held until ${date}`,
    heldHint: 'Nobody else can buy it. After that it goes back on sale.',
    notHeld: (item: string, date: string) => `${item} was held until ${date}`,
    notHeldHint: 'It is back on sale now. Hold it again if it is still in stock.',
    holdLonger: 'Hold longer',
    holdAgain: 'Hold it again',
    heldDone: (date: string) => `Held until ${date}.`,
    soldOut: 'Wanted · sold out',
  },
  parcels: {
    title: 'Parcels',
    back: 'Coming back',
    backNotBooked: 'Not arranged yet',
    backCustomer: 'The customer sends it back themselves',
    backCourier: (courier: string, waybill: string) => `${courier} · Tracking ${waybill}`,
    wants: {
      courier: 'The customer asked for a courier to pick it up.',
      customer: 'The customer said they will send it themselves.',
    },
    label: 'Return label',
    out: 'Going out',
    outNotBooked: 'Not booked yet',
    outHint: {
      arrives: 'You can book it after you mark the old item received.',
      picked_up: 'You can book it after the courier picks the old item up.',
      straight_away: 'You can book it now.',
    } satisfies Record<ExchangeSendWhen, string>,
    order: (n: number) => `Order #${n}`,
    orderHint: 'Pack and ship it from its order page.',
    openOrder: 'Open order',
    sentBack: (courier: string, waybill: string) =>
      [courier, waybill ? `Tracking ${waybill}` : ''].filter(Boolean).join(' · ') ||
      'Sent back to the customer',
    chips: { notSent: 'Not sent', made: 'Order made', sent: 'Sent', waiting: 'Not arranged' },
  },
  said: {
    title: 'What the customer said',
    askedFor: (to: string, from: string) => `Exchange: ${to} instead of ${from}`,
  },
  soldOut: {
    title: (item: string) => `${item} is sold out`,
    body: (item: string, when: string) =>
      `The customer asked for ${item} on ${when}. The last one sold before you approved.`,
    choose: 'Choose what to offer',
    chooseHint: 'The customer can say yes or no. Nothing is picked up until they answer.',
    variant: 'Offer another size or colour',
    variantHint: 'The one you pick is held for them.',
    free: (n: number) => `${n} in stock`,
    freeUnknown: 'In stock',
    sentBack: 'Sent back',
    none: 'Sold out',
    wait: 'Wait for stock',
    waitOn: (date: string) => `More is expected on ${date}, from your purchase order.`,
    waitUnknown: 'No purchase order for it is on its way, so no date can be shown.',
    credit: 'Store credit',
    creditHint: 'They send the old item back and get store credit.',
    refund: 'Refund',
    refundHint: 'They send the old item back and get their money back.',
    decline: 'Decline exchange',
    send: (what: string) => `Send offer: ${what}`,
    sent: 'Offer saved. The customer can answer it on their order page.',
  },
  offer: {
    eyebrow: 'Waiting for the customer',
    title: (what: string) => `You offered ${what}`,
    body: 'They can answer on their order page. No email goes out for this yet, so message them yourself.',
    noTitle: (what: string) => `They said no to ${what}`,
    noBody: 'Offer something else, or decline the exchange.',
    yes: 'They said yes',
    no: 'They said no',
    change: 'Change the offer',
    answered: 'Saved.',
    what: {
      wait: 'to wait for stock',
      store_credit: 'store credit',
      refund: 'a refund',
    },
  },
  customer: {
    pickup: 'Pickup address',
    city: 'City and PIN code',
    placedOn: (date: string) => `Placed on ${date}`,
  },
  failed: 'That did not work. Please try again.',
} as const

/** The GST card: facts only. Nothing here makes or changes a GST document. */
export const aftercareGstContent = {
  title: 'GST',
  swap: 'Same product, no extra money: usually no new GST. The old invoice stays.',
  ask: 'Ask your accountant if you are not sure.',
  oldInvoice: 'Invoice of the old sale',
  noInvoice: `None in ${siteConfig.brand.name}`,
  billedBy: (platform: string) => `Made by ${platform}`,
  creditNote: 'Credit note',
  issued: 'Made, no number saved',
  newOrder: 'New order',
  newOrderValue: '₹0, same product',
  sameFree: 'Same product, free',
  sameFreeHint: 'Usually no new GST. The old invoice stays.',
  lastDate: 'Last date for a credit note',
  lastDateHint: "Or the day you file that year's annual return, if that is earlier.",
  passed: (date: string) => `${date} · passed`,
  inTime: 'If the customer gets money back, you can still make a credit note for the old sale.',
  passedHint:
    'The date has passed, so the GST on the old sale cannot be reduced now. Ask your accountant before you give store credit.',
} as const
