import {
  RETURN_REASON_LABELS,
  type ReturnReason,
  type ReturnStatus,
  type TimelineStepKey,
} from '@commerce/core/returns'

/** Admin words for returns and RTO. Plain on purpose: the owner is not a logistics expert. */
export const returnsContent = {
  title: 'Returns',
  subtitle: 'Items customers are sending back, and parcels the courier brought back (RTO).',
  needDecision: (n: number) => `${n} ${n === 1 ? 'return needs' : 'returns need'} your decision`,
  rules: 'Return rules',
  resource: { singular: 'return', plural: 'returns' },
  openReturn: 'Open return',
  empty: 'No returns yet. When a customer asks to send something back, it shows up here.',
  searchPlaceholder: 'Search by order number, return number, name or email',
  tabs: {
    all: 'All',
    requested: 'Needs your decision',
    inProgress: 'On the way back',
    received: 'Arrived',
    done: 'Done',
    rto: 'RTO',
  },
  columns: {
    return: 'Return',
    order: 'Order',
    customer: 'Customer',
    items: 'Items',
    value: 'Value',
    reason: 'Reason',
    status: 'Status',
    requested: 'Asked on',
  },
  guest: 'Guest',
  itemCount: (n: number) => (n === 1 ? '1 item' : `${n} items`),
  kind: { return: 'Return', rto: 'RTO', exchange: 'Exchange', warranty: 'Warranty claim' },
  rtoReason: 'Courier brought it back',
  status: {
    requested: 'Waiting for you',
    approved: 'Approved',
    rejected: 'Declined',
    in_transit: 'On the way back',
    received: 'Arrived',
    resolved: 'Done',
    cancelled: 'Cancelled',
  } satisfies Record<ReturnStatus, string>,
  viewLabel: 'Return view',
  rtoStatus: { received: 'Back with you', resolved: 'Done' } as Record<string, string>,
  reasons: RETURN_REASON_LABELS satisfies Record<ReturnReason, string>,
  menuLink: 'Returns',
} as const

export const returnDetailContent = {
  back: 'Returns',
  heading: (label: string) => `Return ${label}`,
  rtoHeading: (label: string) => `Returned to you (RTO) ${label}`,
  forOrder: (n: number) => `Order #${n}`,
  askedOn: (when: string) => `Asked on ${when}`,
  cameBackOn: (when: string) => `Came back on ${when}`,
  items: 'Items coming back',
  rtoItems: 'Items in the parcel',
  quantity: (n: number) => `Qty ${n}`,
  restocked: (n: number) => `${n} back in stock`,
  why: 'What the customer said',
  reasonLabel: 'Reason',
  wantsLabel: 'Asked for',
  noteLabel: 'Note',
  noNote: 'No note.',
  photos: 'Photos',
  photoAlt: (n: number) => `Customer photo ${n}`,
  timeline: 'Progress',
  steps: {
    requested: 'Customer asked',
    approved: 'You approved',
    rejected: 'You declined',
    in_transit: 'On the way back',
    received: 'Arrived with you',
    resolved: 'Done',
    cancelled: 'Cancelled',
  } satisfies Record<TimelineStepKey, string>,
  rtoSteps: { received: 'Parcel came back', resolved: 'Done' } as Record<string, string>,
  pending: 'Not yet',
  customer: 'Customer',
  shipTo: 'Pickup address',
  order: 'Order',
  openOrder: 'Open order',
  orderTotal: (amount: string) => `Order total ${amount}`,
  pickup: {
    title: 'How it comes back',
    courier: (courier: string, waybill: string) =>
      `${courier} will collect it. Tracking ${waybill}`,
    customer: 'The customer sends it back themselves.',
    label: 'Return label',
  },
  decision: {
    title: 'Your decision',
    heading: 'Approve or decline this return',
    body: 'Look at the reason and the photos, then approve or decline.',
    nextEyebrow: 'Next step',
    pickupHeading: 'Arrange how it comes back',
    pickupBody: 'Book a courier pickup, or ask the customer to send it.',
    receiveHeading: 'Mark it received when the parcel arrives',
    receiveBody: 'Check the items, then choose whether they go back into stock.',
    approve: 'Approve return',
    reject: 'Decline',
    declinedBecause: (note: string) => `Declined: ${note}`,
  },
  approveDialog: {
    title: 'Approve this return',
    body: 'How should the items come back to you?',
    courier: (label: string) => `${label} picks it up from the customer`,
    courierHint: 'The courier comes to the customer. You get a tracking number.',
    customer: 'Ask the customer to send it',
    customerHint: 'The customer posts it to you. Use this when no courier can collect.',
    later: 'Decide later',
    laterHint: 'Approve now, choose the pickup afterwards.',
    noCourier: 'None of your connected couriers can collect returns, so the customer sends it.',
    confirm: 'Approve',
    arrangeTitle: 'Arrange the pickup',
    arrangeConfirm: 'Save',
    done: 'Return approved. The customer gets an email.',
    arranged: 'Pickup arranged.',
  },
  rejectDialog: {
    title: 'Decline this return',
    body: 'The customer sees this reason in their email and on their order page. Be kind and clear.',
    label: 'Reason',
    placeholder: 'For example: the mousepad has been used and cannot be sold again.',
    confirm: 'Decline return',
    done: 'Return declined. The customer gets an email.',
  },
  arrange: 'Arrange pickup',
  receive: {
    button: 'Mark as received',
    title: 'The parcel arrived',
    body: 'Check the items. Are they in a condition you can sell again?',
    condition: 'Condition',
    good: 'Good, can be sold again',
    used: 'Used',
    damaged: 'Damaged',
    note: 'Note (only you see this)',
    restock: 'Put these items back in stock',
    restockHint: 'Adds them to your stock so they can be sold again.',
    confirm: 'Mark as received',
    done: 'Marked as received.',
  },
  resolve: {
    title: 'Settle this return',
    body: 'Choose what the customer gets.',
    refund: 'Refund',
    refundHint: 'Money goes back the way they paid.',
    credit: 'Store credit',
    creditHint: 'Goes onto their store credit balance, to spend on their next order.',
    exchange: 'Exchange',
    exchangeHint: 'Creates a free draft order for the same items. You then send it like any order.',
    reship: 'Send it again',
    reshipHint: 'Book a new shipment for the same order with your courier.',
    close: 'Close without refund',
    closeHint: 'Nothing more to do (for example, the order was cancelled).',
    amount: 'Amount (₹)',
    full: 'Suggested',
    suggestion: (amount: string) => `Suggested: ${amount} (item price after discount)`,
    rtoSuggestion: (amount: string) => `Suggested: ${amount} (everything the customer paid)`,
    feeLine: (amount: string) => `Refund fee −${amount} already taken off.`,
    available: (amount: string) => `Up to ${amount} can be refunded.`,
    nothingToRefund: 'Nothing left to refund on this order.',
    defaultMethod: (m: string) => `Your usual choice (Settings, Returns): ${m}`,
    methods: { original: 'Refund', store_credit: 'Store credit' },
    how: 'How the money goes back',
    original: 'Back the way they paid',
    originalHint: 'Sent through the payment gateway they paid with.',
    byHand: 'Paid back by hand',
    byHandHint: 'You sent it yourself, for example over UPI. This only records it.',
    method: 'Paid back by',
    handMethods: {
      upi: 'UPI',
      bank_transfer: 'Bank transfer',
      cash: 'Cash',
      cheque: 'Cheque',
      other: 'Other',
    },
    confirmRefund: (amount: string) => `Refund ${amount}`,
    confirmRecord: (amount: string) => `Record ${amount} refund`,
    confirmCredit: (amount: string) => `Give ${amount} store credit`,
    confirmExchange: 'Create exchange draft',
    confirmReship: 'Book new shipment',
    confirmClose: 'Close',
    refunded: (amount: string) => `Refund of ${amount} sent.`,
    recorded: (amount: string, how: string) => `Refund of ${amount} by ${how} recorded.`,
    credited: (amount: string) => `${amount} added to the customer's store credit balance.`,
    exchanged: (n: number) => `Draft order #D${n} created. Open it to send the items.`,
    reshipped: 'New shipment booked.',
    closed: 'Closed.',
  },
  restock: {
    button: 'Put back in stock',
    done: (n: number) => (n === 1 ? '1 item back in stock.' : `${n} items back in stock.`),
    already: 'Items are back in stock.',
    notYet: 'Items are not back in stock yet.',
    /** Asked first when the item arrived damaged or the test found a fault or damage. */
    damagedTitle: 'This item was marked damaged',
    damagedBody: 'Put it back in stock anyway? It can then be sold again.',
  },
  outcome: {
    title: 'Result',
    refund: (amount: string) => `Refunded ${amount}.`,
    /** `last4`: only on returns settled before store credit balances, as a gift card then. */
    store_credit: (amount: string, last4: string | null) =>
      last4
        ? `Gave ${amount} as store credit (an older gift card ending ${last4}).`
        : `Gave ${amount} as store credit, on the customer's balance.`,
    /** `ref` is what follows the #: "D12" while a draft, "2374" once placed. */
    exchange: (ref: string | null) =>
      ref ? `Exchange: order #${ref}.` : 'Exchange draft created.',
    reship: 'Sent out again with a new shipment.',
    none: 'Closed without a refund.',
    openDraft: 'Open draft',
  },
  rto: {
    banner: 'This parcel came back to you undelivered.',
    bannerHint: 'Put the items back in stock, then refund the customer or send it again.',
    shipment: (waybill: string) => `Returned shipment ${waybill}`,
    cost: 'Courier charge for this RTO (₹)',
    costHint: 'What the courier billed you for bringing it back. Used for the RTO totals.',
    costSave: 'Save',
    costSaved: 'Saved.',
  },
  failed: 'That did not work. Please try again.',
  cancel: 'Cancel',
} as const

/** The order page's Returns card. */
export const orderReturnsContent = {
  title: 'Returns',
  none: 'No returns on this order.',
  rtoBanner: 'Returned to you (RTO)',
  rtoHint: 'The courier brought this parcel back. Restock it, then refund or send it again.',
  open: 'Open',
  windowOpen: (date: string) => `Customer can ask for a return until ${date}.`,
  windowClosed: (date: string) => `Return window closed on ${date}.`,
  notDelivered: 'Customers can ask for a return once the order is delivered.',
  disabled: 'Online returns are off (Settings, Returns).',
  create: 'Create return',
  dialog: {
    title: 'Create a return for the customer',
    body: 'Use this when a customer asks by phone or WhatsApp. They get the same emails as an online request.',
    items: 'Items',
    left: (n: number) => `${n} can go back`,
    reason: 'Reason',
    note: 'Note (optional)',
    confirm: 'Create return',
    done: 'Return created.',
    nothing: 'Nothing on this order can be returned right now.',
  },
} as const

/** Settings → Returns. */
export const returnSettingsContent = {
  title: 'Returns',
  subtitle: 'Your return rules. Customers see these on their order page.',
  enabled: 'Let customers ask for returns online',
  enabledHint: 'They pick the items, a reason and can add photos from their order page.',
  window: 'How many days after delivery can they ask?',
  windowHint: 'Most Indian shops use 7 days. The longest you can set is 90 days.',
  days: 'days',
  reasons: 'Which reasons do you accept?',
  reasonsHint: 'Only these show up for customers. Keep at least one.',
  restock: 'Put items back in stock automatically',
  restockHint: 'When a return arrives in good condition, it is added back to your stock.',
  refund: 'When you give money back, suggest',
  refundOptions: {
    original: 'Refund to how they paid',
    store_credit: "Store credit (added to the customer's balance)",
  },
  save: 'Save',
  saved: 'Return rules saved.',
  failed: 'Could not save. Please try again.',
  atLeastOne: 'Choose at least one reason.',
} as const

/** Settings → Returns → Return requests: the switches added with the returns page (22 Dec 2026). */
export const returnRequestSwitchesContent = {
  reviewEvery: 'Review every request',
  reviewEveryHint: 'Nothing is approved until you or your staff approve it.',
  onePerOrder: 'One request per order',
  onePerOrderHint: 'A second request shows "Already requested".',
  unboxingVideo: 'Unboxing video for damaged or wrong items',
  unboxingVideoHint: 'The customer cannot send the request without it.',
  showLink: 'Show "Return or claim" in emails and the footer',
  showLinkHint: 'In the order, shipped and delivered emails.',
} as const

/** Settings → Returns → What customers can ask for: refund, exchange and warranty per item. */
export const askRulesContent = {
  title: 'What customers can ask for',
  description:
    'Choose per brand, collection or product if a refund, an exchange or a warranty claim is allowed. Anything not listed follows "All other products".',
  add: 'Add rule',
  columns: { applies: 'Applies to', refund: 'Refund', exchange: 'Exchange', warranty: 'Warranty' },
  allOther: 'All other products',
  defaultLabel: 'Default',
  kinds: { brand: 'Brand', collection: 'Collection', product: 'Product' },
  productCount: (n: number) => (n === 1 ? '1 product' : `${n} products`),
  allowed: 'Allowed',
  notAllowed: 'Not allowed',
  noWarranty: 'No warranty',
  gone: 'Deleted item',
  edit: 'Edit',
  editLabel: (name: string) => `Edit ${name}`,
  order: 'A product rule beats a collection rule, and a collection rule beats a brand rule.',
  dialog: {
    add: 'Add rule',
    edit: 'Edit rule',
    editDefaults: 'All other products',
    defaultsHint: 'Used for every product that has no rule. Saved with the Save button.',
    kindLabel: 'Applies to',
    kinds: {
      brand: { label: 'Brand', hint: 'Every product of one brand' },
      collection: { label: 'Collection', hint: 'Every product in it' },
      product: { label: 'Product', hint: 'One product, all its sizes' },
    },
    brand: 'Brand',
    noBrands: 'Your products have no brand yet. Add one under Vendor on a product.',
    collection: 'Collection',
    collectionTitle: 'Choose a collection',
    noCollection: 'No collection chosen.',
    product: 'Product',
    productTitle: 'Choose a product',
    noProduct: 'No product chosen.',
    browse: 'Choose',
    removePicked: (name: string) => `Remove ${name}`,
    refund: 'Refund allowed',
    refundHint: 'The customer can ask for their money back.',
    refundDefaultHint: 'Off: customers cannot ask for returns online at all.',
    exchange: 'Exchange allowed',
    exchangeHint: 'The customer can ask for another size or colour.',
    exchangesOff: 'Exchanges are off for your shop, so none are offered.',
    length: 'Warranty',
    unit: 'Days, months or years',
    lengthHint: 'Counted from delivery. 0 means no warranty, so no claims.',
    serial: 'Ask for a serial number',
    save: 'Save',
    done: 'Done',
    saved: 'Rule saved.',
    failed: 'That did not work. Please try again.',
    remove: 'Remove rule',
    removed: 'Rule removed.',
  },
} as const

/** Settings → Returns → Refund fee. */
export const refundFeeContent = {
  title: 'Refund fee',
  description:
    'Kept from each refund when a customer returns an item. Not taken on exchanges or warranty claims.',
  cod: 'Cash on delivery orders (₹)',
  codHint: 'A fixed amount per refund.',
  prepaid: 'Prepaid orders (%)',
  prepaidHint: 'Of the item price.',
} as const

/** Settings → Returns → Returns shown to Google: the written policy for the structured data. */
export const googleReturnsContent = {
  title: 'Returns shown to Google',
  description:
    'What Google Shopping and search results say about your returns. Match your refund and returns policy page, even when online return requests are off.',
  on: 'Use my returns policy',
  onHint:
    'Off: Google sees returns only when online return requests are on. On: it sees the terms below.',
  accepts: 'We take items back',
  acceptsHint: 'Faulty, damaged or wrong items count. Off tells Google you take no returns.',
  window: 'Days after delivery',
  refund: 'Refunded as',
  method: 'How items come back',
  fees: 'Who pays for the return',
  notStated: 'Not stated',
  refundOptions: { full: 'Full refund', store_credit: 'Store credit', exchange: 'Exchange only' },
  methodOptions: { mail: 'By courier', in_store: 'In store', kiosk: 'At a drop-off point' },
  feeOptions: { free: 'We pay', customer: 'The customer pays' },
} as const

/** Settings → Returns → Before an order ships: the shop's own cancel and address change. */
export const selfServiceContent = {
  title: 'Before an order ships',
  description:
    'Let customers fix their order from their order page, until it is packed or a courier is booked.',
  cancel: 'Customers can cancel orders before they ship',
  cancelHint:
    'Cash on delivery and unpaid orders cancel at once. A paid order is held and waits for you: cancel it from the order to refund.',
  address: 'Customers can change the address before they ship',
  addressHint:
    'Only within the same state and delivery price. Anything else asks them to contact you.',
} as const

/** Settings → Returns → Reasons: the store's own reasons, in its words (#180). */
export const returnCustomReasonsContent = {
  title: 'Your own reasons',
  description: 'Add reasons in your words. Customers see them after the ones above.',
  label: 'New reason',
  placeholder: 'For example: It arrived too late',
  add: 'Add',
  remove: (reason: string) => `Remove "${reason}"`,
  duplicate: 'You already have that reason.',
  limit: (max: number) => `You can add up to ${max} reasons.`,
} as const

/** Settings → Returns: the auto-approve rule, and what a customer asked for. */
export const returnRulesContent = {
  autoTitle: 'Approve returns automatically',
  autoDescription:
    'Requests that match are approved straight away. You still arrange the pickup and check the parcel when it arrives.',
  auto: 'Approve matching requests automatically',
  autoReasons: 'For these reasons',
  autoMax: 'Up to this value',
  autoMaxHint: 'In rupees. 0 means any value.',
  wants: {
    refund: 'Wants their money back',
    exchange: 'Wants an exchange',
    store_credit: 'Wants store credit',
  } as Record<string, string>,
  swapTo: (from: string, to: string) => `${from} for ${to}`,
  autoApproved: 'Approved automatically by your return rules',
} as const

/** Row and bulk actions on the Returns list (decide, mark arrived, close) without opening each. */
export const returnListActionsContent = {
  approve: 'Approve',
  approveSelected: (n: number) => `Approve ${n}`,
  approveTitle: (n: number) => `Approve ${n === 1 ? 'this return' : `${n} returns`}?`,
  approveBody:
    'Each customer gets an email that their return is approved. Choose how the items come back (courier pickup or the customer sends them) on each return page.',
  close: 'Close return',
  closeSelected: (n: number) => `Close ${n}`,
  closeTitle: (n: number) => `Close ${n === 1 ? 'this return' : `${n} returns`} without a refund?`,
  closeBody:
    'Closing settles the return with no refund, store credit or exchange. Only returns that have arrived can be closed; the rest are skipped.',
  summary: (done: number, skipped: number, failed: number) =>
    [
      `${done} ${done === 1 ? 'return' : 'returns'} updated`,
      skipped > 0 ? `${skipped} skipped` : null,
      failed > 0 ? `${failed} failed` : null,
    ]
      .filter(Boolean)
      .join(', '),
}
