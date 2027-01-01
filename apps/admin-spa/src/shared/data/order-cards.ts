/** The order page's "Ships from" card: one parcel per warehouse. */
export const parcelsCardContent = {
  title: (count: number) => (count === 1 ? 'Ships from' : `Ships in ${count} parcels`),
  parcel: (position: number) => `Parcel ${position}`,
  from: (place: string) => `From ${place}`,
  billedUnder: (gstin: string) => `GST ${gstin}`,
  units: (count: number) => (count === 1 ? '1 item' : `${count} items`),
  status: {
    open: 'To pack',
    on_hold: 'On hold (pre-order)',
    fulfilled: 'Packed',
    cancelled: 'Cancelled',
  },
  needsTransfer: 'Needs stock moved',
  needsTransferHelp:
    'This location did not have all of it when the order was placed. Move the stock here before packing.',
  packed: (done: number, of: number) => `${done} of ${of} packed`,
}

/** The order page's Profit card (order/profit.ts in core). */
export const profitCardContent = {
  title: 'Profit',
  netSales: 'Net sales (without GST)',
  goods: 'Cost of goods',
  packing: 'Packing',
  courier: 'Delivery',
  messages: 'Messages',
  insurance: 'Shipping insurance',
  fees: 'Payment fees',
  /** Paid in another currency: our rupee figure less what the gateway converted it to. */
  conversion: 'Currency conversion',
  rto: 'RTO costs',
  /** A replacement order: what the company gave for the faulty item. */
  supplierCredit: "Company's credit",
  carriedOver: (amount: string) =>
    `${amount} of this order was paid with the old order's money, so it is not counted as a new sale. The Replacement card has the profit on both orders.`,
  profit: 'Profit',
  margin: (percent: string) => `${percent} margin`,
  notes: {
    costEstimated: 'Some item costs were filled in after the sale from the cost at that time.',
    costMissing: 'Some items have no cost yet, so they count as free. Add the cost on the product.',
    courierMissing: 'The courier charge is not known yet. Add it below.',
    courierEstimated:
      'Delivery is estimated (the courier quote at checkout, else your highest charge to this state or country in 60 days, else your default) until the courier charge is known. Add it below when you have it.',
    courierDefaultAbroad:
      'This parcel goes abroad and there is no courier quote or recent charge abroad to go by, so delivery counts your default per parcel. Add the courier charge below when you have it.',
    packingEstimated: 'Packing is your box cost today; it is fixed when the parcel is booked.',
    packingMissing:
      'Your box has no cost set, so packing counts as nothing. Add it in Settings › Shipping.',
    feeFromRate:
      'Payment fees are estimated from your rates in Settings › Costs for profit until the payment gateway reports the actual fee.',
    feeMissing: 'No fee rate is set for this payment method.',
    gstEstimated:
      'GST was not saved on this order, so it is worked out from the products’ GST rates.',
    conversionEstimated:
      'The shopper paid in another currency. Until the gateway reports what it converted the payment to, it counts at your rupee prices, so the exchange difference is not in the profit yet.',
  },
  feeSource: {
    actual: 'Actual',
    estimated: 'Estimated',
    mixed: 'Partly estimated',
  },
  feeSourceHelp: {
    actual: 'The fee Razorpay or Cashfree reported for this payment.',
    estimated: 'From your rates, until the gateway reports the actual fee.',
    mixed: 'Some fees are actual, the rest from your rates until the gateway reports them.',
  },
  setRates: 'Set fee rates',
  estimatedTag: 'Estimated',
  estimatedDetail: 'estimated',
  atLeast: (amount: string) => `at least ${amount}`,
  floor:
    'Based on the costs you entered. Your real profit may be higher or lower if some costs differ.',
  courierLabel: 'Courier charge (₹)',
  courierSave: 'Save',
  courierSaved: 'Courier charge saved',
  courierInvalid: 'Type an amount in rupees, like 65 or 65.50.',
  failed: 'Could not save',
}

/** The order page's Delivery option card: the route chosen at checkout, backup, shipping margin. */
export const deliveryRouteCardContent = {
  title: 'Delivery option',
  via: (service: string, app: string) => `${service} via ${app}`,
  insured: 'Insured',
  promised: (range: string) => `Promised ${range}`,
  /** A split cart: each parcel's own courier, headed by where it leaves from. */
  parcelFrom: (position: number, place: string) => `Parcel ${position} · from ${place}`,
  otherPlace: 'another location',
  preorder: 'Pre-order',
  noRoute: 'No courier saved',
  backupTag: 'Placed on backup',
  backupHelp:
    'Couriers did not answer at checkout, so this order was charged your zone rate and saved no route. Book it with your courier rules; product route rules still apply.',
  charged: 'Shipping charged',
  courier: 'Courier',
  courierFrom: {
    booking: 'from the booking',
    quote: 'quoted at checkout',
    mixed: 'booked parcels, the rest as quoted at checkout',
  },
  insurance: 'Insurance',
  margin: 'Shipping margin',
  marginUnknown: 'The margin shows once the parcel is booked and its courier charge is known.',
}

/** The order page's card for a "Calculated by courier" rate: the service the shopper picked. */
export const courierPickCardContent = {
  title: 'Courier chosen at checkout',
  service: (service: string, app: string) => `${service} via ${app}`,
  quoted: (amount: string) => `Courier quoted ${amount}`,
  handling: (amount: string) => `Handling fee ${amount}`,
  help: 'Create shipment starts on this service with this courier.',
}

/** The order page's Partly shipped card (Figma 918:10852). Dates come formatted. */
export const partlyShippedContent = {
  title: (orderNumber: number) => `Order #${orderNumber}`,
  chip: (shipped: number, of: number) => `Partly shipped · ${shipped} of ${of} parcels`,
  parcel: (n: number) => `Parcel ${n}`,
  toShip: 'To ship',
  fulfilled: 'Fulfilled',
  noLabel: 'Shipped without a label here (marked as shipped, or before the order came over).',
  track: 'Track',
  createShipment: 'Create shipment',
  label: (courier: string, awb: string, shipped: string, deliveryBy: string | null) =>
    [courier, `AWB ${awb}`, `shipped ${shipped}`, deliveryBy ? `delivery by ${deliveryBy}` : null]
      .filter(Boolean)
      .join(' · '),
  preorder: (date: string | null) => (date ? `Pre-order · arrives ${date}` : 'Pre-order'),
  moreInStock: (n: number, date: string | null) =>
    date ? `${n} more in stock on ${date}` : `${n} more not in stock yet`,
  readyWhen: (orderNumber: number, n: number, of: number) =>
    `Ready when the items arrive; it then appears in Shipments › To ship as #${orderNumber} · Part ${n} of ${of}.`,
  told: (date: string, parts: number) =>
    `Customer was told on ${date} that the order ships in ${parts} parts.`,
}

/** "Ship together" on the parcels card: every item has arrived, so the parcels go as one. */
export const shipTogetherContent = {
  button: 'Ship together',
  title: (parcels: number) => `Ship these ${parcels} parcels together?`,
  body: 'These items go in one parcel, with one label and one courier charge:',
  quantity: (n: number) => `× ${n}`,
  confirm: 'Ship together',
  done: 'The items are now in one parcel. Create its shipment next.',
  failed: 'The parcels could not be joined.',
}

/** The order page's status cards after the Shopify comparison (24 Nov 2026). */
export const orderStatusCardsContent = {
  /** "#1001-F1": the order's parcel, beside the Fulfilled title. */
  parcelNumber: (orderNumber: number, position: number) => `#${orderNumber}-F${position}`,
  shipped: (date: string) => `Shipped ${date}`,
  awb: (waybill: string) => `AWB ${waybill}`,
  trackHint: 'Open tracking on the courier site',
  markDelivered: 'Mark as delivered',
  /** The Unfulfilled card's top line when the order ships in one parcel. */
  shipsFrom: (place: string) => `Ships from ${place}`,
  gstSplit: 'Show the GST split',
}

/** The order page's Notes card: the order's note (the shopper's checkout note, or staff's). */
export const orderNotesCardContent = {
  title: 'Notes',
  empty: 'No notes',
  edit: 'Edit note',
  dialogTitle: 'Order note',
  dialogBody: 'Saved on this order and printed on its packing slip. The customer is not told.',
  label: 'Note',
  placeholder: 'Add a note about this order',
  save: 'Save',
  cancel: 'Cancel',
  saved: 'Note saved',
  failed: 'Could not save the note',
}
