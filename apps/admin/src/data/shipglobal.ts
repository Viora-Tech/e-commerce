/** Copy for the ShipGlobal app (Apps → ShipGlobal). Hindi overlay: `hi/shipglobal.ts`. */
export const shipglobalAppContent = {
  connect: {
    title: 'Connect ShipGlobal',
    intro: 'Ship orders abroad with your own ShipGlobal account. Three steps, about five minutes.',
    dashboardUrl: 'https://v2.app.shipglobal.in/auth/login',
    signupUrl: 'https://v2.app.shipglobal.in/auth/signup',
    openDashboard: 'Open ShipGlobal',
    noAccount: "Don't have a ShipGlobal account?",
    signUp: 'Sign up',
    steps: {
      one: {
        title: 'Sign in to ShipGlobal',
        body: 'Sign in to your ShipGlobal account and finish its KYC (GSTIN and IEC), so ShipGlobal can file your exports.',
      },
      two: {
        title: 'Copy the API username and password',
        body: 'In ShipGlobal, open Settings › API and copy the API username and API password. Ask ShipGlobal support if you see no API section.',
        warning:
          'ShipGlobal has no test mode for its API: every booking is a real label, paid from your ShipGlobal wallet.',
      },
      three: {
        title: 'Paste them below and add your export details',
        body: 'Add the PIN code and city parcels leave from, your IEC and the service to book by default. Then use "Test connection".',
      },
    },
    stepDone: 'Done',
    stepLabel: (n: number) => `Step ${n}`,
    fields: {
      username: { label: 'API username', help: 'From ShipGlobal › Settings › API.' },
      password: {
        label: 'API password',
        help: 'Shown next to the API username. Stored encrypted.',
      },
      addressNickname: {
        label: 'Pickup address nickname',
        help: 'Optional. The nickname of a saved ShipGlobal pickup address. Leave blank to use your default one.',
      },
      customerNickname: {
        label: 'Customer nickname',
        help: 'Franchise accounts only, as ShipGlobal gave it. Leave blank otherwise.',
      },
      originPincode: {
        label: 'Origin PIN code',
        help: 'The 6-digit PIN code your parcels leave from.',
      },
      originCity: { label: 'Origin city', help: 'The city of that PIN code.' },
      iec: {
        label: 'IEC (Importer-Exporter Code)',
        help: 'Your 10-character code from DGFT. Indian customs needs it to clear a commercial export.',
      },
      iossNumber: {
        label: 'IOSS number',
        help: 'Optional. For parcels to the EU, if you are registered for IOSS.',
      },
      service: {
        label: 'Default service',
        help: 'Booked when you don’t pick one from the live rates in Create shipment.',
      },
    },
    testConnection: 'Test connection',
    testing: 'Testing…',
    testHint: 'We ask ShipGlobal for a sample rate with this login. Nothing is booked or charged.',
    rateLimited: 'Too many attempts. Wait a few minutes and try again.',
  },
  overview: {
    title: 'ShipGlobal',
    subtitle:
      'Ship orders abroad with ShipGlobal: live rates, export bookings with customs lines, labels and tracking.',
    notConnected:
      'Not connected yet. Add your ShipGlobal API username and password to start shipping abroad.',
    connectCta: 'Connect your account',
    connected: 'Connected',
    connectedAndTested: 'Connected ✓ tested',
    goToShipments: 'Open the Shipments workspace',
    goToShipmentsHelp:
      'Orders going abroad show every ShipGlobal service in Create shipment with its live price. Domestic orders keep using your Indian courier.',
    capabilitiesHeading: 'What this app can do',
    capabilities: {
      serviceability: 'Offer ShipGlobal for orders going abroad',
      rates: 'Live prices and transit times for every ShipGlobal service',
      create_shipment: 'Book an export with the customs lines filled from your products',
      label: 'Pay for the label from your ShipGlobal wallet and print it from the order',
      tracking: 'Tracking updates on the order, automatically',
      cancel: 'Cancel a label from here, refunded to your ShipGlobal wallet',
      international: 'Exports from India, with HS codes and IOSS sent per order',
    } as Record<string, string>,
    notYetSupported: 'Not yet available for ShipGlobal',
    notYetSupportedItems: [
      'Pickups: book them in ShipGlobal',
      'Domestic parcels and cash on delivery',
    ],
    copied: 'Copied',
  },
}

/**
 * Create shipment when ShipGlobal saved the order but the booking is not finished: the note above
 * the package, and each refusal by its step (`CourierErrorDetail`). The API's own sentences
 * (packages/shipping-shipglobal booking-messages.ts) say the same in English.
 */
export const shipglobalBookingContent = {
  /** ShipGlobal's own words, kept as they came. */
  said: (words: string) => (words ? ` ShipGlobal said: "${words}".` : ''),
  note: {
    title: (number: string) => `Already saved at ShipGlobal as ${number}`,
    unpaid: (number: string) =>
      `It is not paid yet. Book with ShipGlobal and we pay for this same order, not a second one. If you change the weight, size, service, address or items, we cancel ${number} there first and make a new order.`,
    unclear:
      'ShipGlobal did not say if it is paid. Book with ShipGlobal and we check that first, so you never pay twice.',
    asked: (number: string) =>
      `We could not tell if it is paid. If it is, use "Ship it yourself" and enter ${number}. If you book with ShipGlobal again, we cancel ${number} there and make a new order.`,
  },
  steps: {
    add_money: (number: string) =>
      `Your order is saved at ShipGlobal as ${number}, but there is not enough money in your ShipGlobal wallet to pay for it. Add money to your ShipGlobal wallet, then click Create shipment again here: it pays for this same order.`,
    label_refused: (number: string) =>
      `Your order is saved at ShipGlobal as ${number}, but ShipGlobal did not make its label, so nothing was paid. Fix the problem, then click Create shipment again here: it continues this same order. If you already paid for ${number} on ShipGlobal, enter its tracking number here with "Ship it yourself".`,
    unclear: (number: string) =>
      `Your order is saved at ShipGlobal as ${number}, but ShipGlobal did not answer when we asked to pay for it, so we can't tell if money was taken. Look at ${number} on ShipGlobal. If it is paid, enter its tracking number here with "Ship it yourself". If it is not, click Create shipment again here and we check it once more.`,
    will_replace: (number: string) =>
      `We still can't tell if ${number} is paid on ShipGlobal, so we did not pay again. If it is paid, enter its tracking number here with "Ship it yourself". If it is not, click Create shipment again here: we cancel ${number} (ShipGlobal gives back any money it took) and make a new order.`,
    paid_before: (number: string) =>
      `ShipGlobal already has this parcel as ${number}, paid with the details from before your change. To send it like that, enter its tracking number here with "Ship it yourself". To use the new details, click Create shipment again here: we cancel ${number} (ShipGlobal gives the money back) and make a new order.`,
    on_its_way: (number: string) =>
      `ShipGlobal already has this parcel on its way as ${number}, with the details from before your change, so we did not book it again. To save it on this order, enter its tracking number here with "Ship it yourself".`,
    not_cancelled: (number: string) =>
      `ShipGlobal still has this parcel saved as ${number}, and did not cancel it, so we did not add another one. Cancel ${number} on ShipGlobal, then click Create shipment again here.`,
  },
  orderExists: (invoice: string) =>
    `This order (invoice ${invoice}) is already in your ShipGlobal panel, so it was not added again. Pay for it there, then enter its tracking number here with "Ship it yourself".`,
  orderExistsAfterCancel: (invoice: string, number: string) =>
    `The earlier order ${number} was cancelled on ShipGlobal, but ShipGlobal does not take a new one with the same invoice number (${invoice}). Make the order in your ShipGlobal panel, then enter its tracking number here with "Ship it yourself".`,
  noNumber: (invoice: string, orderId: string) =>
    `ShipGlobal took the order (invoice ${invoice}) but sent back no tracking number we can read.${orderId ? ` Its order id there: ${orderId}.` : ''} Don't book it here again. Open your ShipGlobal panel, pay for the order there, then enter its tracking number here with "Ship it yourself".`,
  /** The field names ShipGlobal sent, for our support team. */
  forSupport: (fields: string) => (fields ? ` For support: the answer had ${fields}.` : ''),
  maybeSaved: (invoice: string) =>
    `ShipGlobal did not answer properly, so we can't tell if it saved the order. Look for invoice ${invoice} in your ShipGlobal panel before you click Create shipment again. If it is there, pay for it there and enter its tracking number here with "Ship it yourself".`,
}
