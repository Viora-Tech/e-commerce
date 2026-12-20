/** Copy for Settings → Shipping & delivery and the order shipment panel. */
export const shippingSettingsContent = {
  title: 'Shipping & delivery',
  intro: 'Where you deliver, what it costs, and when orders go out.',
  whatsThis: {
    trigger: "What's this?",
    title: 'How shipping works',
    body: 'You set delivery prices for the places you ship to. When an order comes in, you pack it in one of your boxes and a courier picks it up. Couriers like Delhivery and Shiprocket are connected in Apps.',
  },
  health: {
    ready: (names: string) => `${names} connected. Pickups and tracking work.`,
    noCourier: 'No courier connected yet.',
    noCourierHelp:
      'You can still pack and send orders yourself. Connect a courier to book pickups and share tracking.',
    connect: 'Connect a courier',
    /** Couriers are connected, and every one is switched off. */
    allOff: 'Every courier is off.',
    allOffShort: 'All off',
    allOffHelp:
      'New orders can’t be booked with a courier here. Turn one on under Which courier ships.',
  },
  sections: {
    rates: 'Where you ship and what it costs',
    boxes: 'Your boxes',
    dispatch: 'When orders go out',
    courier: 'Which courier ships',
    pincode: 'Check delivery to a pincode',
  },
  advanced: {
    heading: 'Advanced',
    help: 'Developer tools',
    demo: 'Demo courier',
    demoHelp:
      'A pretend courier so you can test orders end to end without a real account. Only in development.',
    saveFirst: 'Save or discard your changes above first.',
  },
  saved: 'Shipping settings saved',
  saveFailed: 'Could not save shipping settings',
  unsaved: 'Unsaved changes',
  save: 'Save',
  discard: 'Discard',
  courierRule: {
    heading: 'Which courier ships',
    intro:
      'When you have more than one courier, this picks one for each order. You can always choose a different courier for a single order.',
    oneCourier: 'You have one courier, so it ships every order.',
    noCourier: 'No courier connected yet. Connect Delhivery or Shiprocket in Apps.',
    manage: 'Connect or manage couriers in Apps',
    mode: {
      label: 'Pick the courier by',
      cheapest: 'Cheapest price (recommended)',
      fastest: 'Fastest delivery',
      preferred: 'Always the same courier',
      per_zone: 'The state it goes to',
    },
    preferredLabel: 'Courier',
    zonesHeading: 'Rules by state',
    zonesHelp: 'The first matching row wins. A state left out uses the fallback below.',
    addZone: 'Add a rule',
    removeZone: 'Remove',
    zoneStates: 'States (2-letter codes, comma separated)',
    zoneCourier: 'Courier',
    fallbackLabel: 'For every other state',
  },
  boxPresets: {
    heading: 'Packages',
    intro:
      'The boxes, envelopes and soft packages you pack orders in. Your main box fills in the size and weight when you book a courier, so you do not type them every time.',
    empty: 'No boxes yet. Add the box you use most.',
    name: 'Name',
    namePlaceholder: 'Small box',
    kind: 'Type',
    kinds: { box: 'Box', envelope: 'Envelope', soft_package: 'Soft package' },
    length: 'Length (cm)',
    width: 'Width (cm)',
    height: 'Height (cm)',
    weight: 'Packing weight (g)',
    weightHelp:
      'Packing weight is the empty box, bubble wrap and invoice. It is added to the product weights to get the parcel weight.',
    cost: 'Cost (₹)',
    costHelp:
      'What one box and its filler cost you, counted once per parcel in order profit. Before GST if you are GST-registered, else what you pay. Leave it empty and packing counts as nothing.',
    default: 'Main box',
    makeDefault: 'Make main box',
    remove: 'Remove',
    add: 'Add a box',
  },
  policy: {
    heading: 'When orders go out',
    intro: 'Tell us when you send parcels, so the delivery date customers see is one you can keep.',
    originPincode: 'Pincode you send parcels from',
    cutoff: 'Last order time for same-day sending',
    cutoffHelp:
      'Orders placed before this time on a working day go out the same day. 24-hour time, like 14:00.',
    workingDays: 'Days you send parcels',
    deliveryDays: 'Days couriers deliver',
    deliveryDaysHelp: 'Most Indian couriers deliver on Sundays, even when you are closed.',
    holidays: 'Days you are closed',
    holidaysHelp:
      'One per line. 2026-10-20 for one day, or 01-26 for the same day every year (Republic Day).',
    minTransit: 'Usual delivery time: fewest days',
    maxTransit: 'Usual delivery time: most days',
    transitHelp: 'Used when the courier does not tell us how long delivery takes.',
    codAllowed: 'Offer cash on delivery where the courier allows it',
    insureByDefault: 'Shipping insurance on by default',
    insureByDefaultHelp:
      'Create shipment starts with insurance switched on, for one order and in bulk. You can still turn it off for any order.',
    more: 'More options',
    moreHelp: 'Delivery days, return address, insurance',
    warehouse: 'Pickup and return address',
    warehouseHelp: 'Couriers pick up your parcels from here, and returned parcels come back here.',
    warehouseEmpty: 'Empty: couriers use your store address from Store details.',
    warehouseEmptyLink: 'Open Store details',
    warehouseName: 'Name',
    line1: 'Address line 1',
    line2: 'Address line 2',
    city: 'City',
    state: 'State',
    statePlaceholder: 'Choose a state',
    phone: 'Phone',
    insuranceThreshold: 'Insure parcels worth more than (₹)',
    insuranceThresholdHelp:
      'Orders at or above this value are insured by default when you book the shipment. Set to 0 to never insure automatically; you can still switch it on for one shipment.',
    lowWalletBalance: 'Warn me when my courier wallet is below (₹)',
    lowWalletBalanceHelp:
      'The wallet card in Shipments warns you once your balance drops below this.',
  },
  weekdays: [
    { value: 1, label: 'Mon' },
    { value: 2, label: 'Tue' },
    { value: 3, label: 'Wed' },
    { value: 4, label: 'Thu' },
    { value: 5, label: 'Fri' },
    { value: 6, label: 'Sat' },
    { value: 7, label: 'Sun' },
  ],
  tryPin: {
    heading: 'Check delivery to a pincode',
    help: 'See exactly what a customer there sees on the product page. Save your changes first.',
    label: 'Pincode',
    button: 'Check',
    checking: 'Checking…',
    failed: 'Could not check this pincode. Please try again.',
    serviceable: (range: string, dispatch: string) => `Delivers ${range}. Dispatches ${dispatch}.`,
    cod: (ok: boolean) => (ok ? 'COD available.' : 'Prepaid only.'),
    fallback: 'Courier did not answer; fallback transit days were used.',
    noCourier: 'No courier connected, so your standard transit days were used.',
    remote: (days: number) =>
      `Remote area: ${days === 1 ? '1 extra day' : `${days} extra days`} added to your standard transit days.`,
    unserviceable: (reason: string) => `Not serviceable: ${reason}`,
  },
} as const

/** The read-only details of a booked shipment: after booking, on the order, from Shipments. */
export const shipmentDetailsContent = {
  heading: 'Shipment details',
  open: 'Shipment details',
  loading: 'Loading the shipment…',
  failed: 'Could not load this shipment.',
  awb: 'AWB',
  status: 'Status',
  payment: 'Payment',
  prepaid: 'Prepaid',
  cod: (amount: string) => `Cash on delivery, collect ${amount}`,
  codNoAmount: 'Cash on delivery',
  package: 'Package',
  weight: (kg: string) => `${kg} kg`,
  size: (l: number, w: number, h: number) => `${l} × ${w} × ${h} cm`,
  pickup: 'Pickup',
  pickupOn: (date: string, time: string) => `Pickup requested for ${date}, from ${time}`,
  /** The courier scheduled it itself when the parcel was booked (RapidShyp), in its own slot. */
  pickupAtBooking: (date: string) =>
    `Pickup scheduled for ${date}: the courier booked it with the shipment and comes in its own time slot`,
  noPickup:
    'Not requested yet. Until it is, the parcel waits in the courier’s “Ready to Ship” list.',
  requestPickup: 'Request pickup',
  pickupMissed: (date: string, time: string) =>
    `Pickup on ${date}, from ${time}, was missed: the courier did not collect it`,
  requestPickupAgain: 'Book pickup again',
  pickupFrom: 'Picked up from',
  created: 'Booked',
  printLabel: 'Print label',
  track: 'Track',
  /** After pickup, a courier that takes an RTO over its API (Delhivery). */
  returnToSender: 'Return to sender (RTO)',
  /** After pickup, any other courier: its API takes no RTO request (owner, 12 Dec 2026). */
  askCourierRto: (courier: string) => `Picked up. Ask ${courier} for an RTO in their panel.`,
  /** Why Cancel is not offered, by `cancelBlock`. */
  blocked: {
    not_supported:
      'This courier does not take cancellations from here. Cancel it on the courier’s own site.',
    cancelled: 'This shipment was cancelled. The order can be booked again.',
    picked_up:
      'The courier has collected this parcel, so it can no longer be cancelled. Ask the courier for a return (RTO) instead.',
    settled: 'This parcel was delivered or returned, so there is nothing to cancel.',
    in_manifest:
      'This parcel is on a manifest you handed to the courier, so it can no longer be cancelled.',
  } as Record<'not_supported' | 'cancelled' | 'picked_up' | 'settled' | 'in_manifest', string>,
  /** Delhivery refused the booking: it has no pickup location by the name we sent. */
  noPickupLocation: {
    title: 'Delhivery has no pickup location by this name',
    body: 'The booking used this pickup location name, and your Delhivery account has none spelled exactly like it:',
    fix: 'Open Delhivery One, go to Settings → Pickup locations, and copy the name exactly. Paste it in Apps → Delhivery → Connect (Pickup location name), or on the location in Settings → Locations. Staging (test) accounts have their own pickup locations.',
    openDelhivery: 'Open Delhivery One',
    help: 'Delhivery help: pickup locations',
    connect: 'Open Delhivery Connect',
    name: 'Pickup location name',
  },
} as const

export const shipmentPanelContent = {
  heading: 'Shipment',
  none: 'No shipment booked yet.',
  book: 'Create shipment',
  booking: 'Booking…',
  booked: (waybill: string) => `Shipment booked, AWB ${waybill}`,
  refresh: 'Refresh tracking',
  cancel: 'Cancel shipment',
  cancelled: 'Shipment cancelled',
  label: 'Print label',
  track: 'Track on courier site',
  waybill: 'AWB',
  courier: 'Courier',
  updated: 'Updated',
  expected: 'Expected',
  events: 'Scans',
  noEvents: 'No scans yet.',
  /** The scans list shows the latest three until opened. */
  showAllScans: (n: number) => `Show all ${n} scans`,
  showFewerScans: 'Show fewer scans',
  status: {
    created: 'Label created',
    picked_up: 'Picked up',
    in_transit: 'In transit',
    out_for_delivery: 'Out for delivery',
    delivered: 'Delivered',
    rto: 'Returning to origin',
    cancelled: 'Cancelled',
    lost: 'Lost by courier',
  } as Record<string, string>,
} as const

/** "Edit tracking" on a shipment entered by hand (no courier app behind it). */
export const editTrackingContent = {
  action: 'Edit tracking',
  title: 'Edit tracking details',
  body: 'Fix the tracking number or courier. If the customer already got the shipped message, they get the new details too.',
  /** A shipment a courier app booked (RapidShyp can move a parcel to a new AWB). */
  courierBody: (courier: string) =>
    `Use this when ${courier} moved the parcel to a new AWB. Enter the AWB ${courier} shows now: tracking starts again from it, and the customer gets the new details if they already had the shipped message.`,
  waybill: 'Tracking number',
  courier: 'Courier',
  courierPlaceholder: 'Blue Dart',
  trackingUrl: 'Tracking link',
  trackingUrlPlaceholder: 'https://',
  linkNeedsNumber: 'Add the tracking number too — the link is only saved with it.',
  linkNoNumber: 'This link has no tracking number in it. Enter the tracking number.',
  cancel: 'Cancel',
  save: 'Save',
  saved: 'Tracking details saved',
  failed: 'Could not save the tracking details',
} as const
