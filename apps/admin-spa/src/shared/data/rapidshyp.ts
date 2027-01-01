/** Copy for the RapidShyp app (Apps → RapidShyp). */
export const rapidshypAppContent = {
  connect: {
    title: 'Connect RapidShyp',
    intro: 'Follow the three steps below to link your RapidShyp account. It takes about a minute.',
    dashboardUrl: 'https://app.rapidshyp.com/',
    signupUrl: 'https://www.rapidshyp.com/',
    openDashboard: 'Open RapidShyp',
    noAccount: "Don't have a RapidShyp account?",
    signUp: 'Sign up',
    steps: {
      one: {
        title: 'Generate an API key',
        body: "In your RapidShyp dashboard, look under Settings for the API key generator and create one. If you don't see it on your plan, email techsupport@rapidshyp.com and ask them to enable API access for your account.",
      },
      two: {
        title: 'Copy the API key',
        body: 'RapidShyp may not show the full key again later, so save it somewhere safe (a password manager) the moment you generate it.',
      },
      three: {
        title: 'Paste it below and pick your pickup location',
        body: 'Fill in the fields, then use "Test connection" to make sure everything works before saving.',
      },
    },
    stepDone: 'Done',
    stepLabel: (n: number) => `Step ${n}`,
    fields: {
      apiKey: {
        label: 'API key',
        help: 'From your RapidShyp dashboard (Settings → API).',
      },
      storeName: {
        label: 'Store name',
        help: 'RapidShyp\'s channel identifier. Use "DEFAULT" unless RapidShyp set up a named sales channel for you.',
      },
      pickupAddressName: {
        label: 'Pickup location nickname',
        help: 'Must match a pickup location nickname registered in RapidShyp exactly, including spacing and capitalisation.',
        helpWithLocations: 'Pick the pickup location this store ships from.',
      },
      originPincode: {
        label: 'Origin PIN code',
        help: 'The 6-digit PIN code your parcels ship from. We use this to test the connection and to compare courier rates.',
      },
    },
    testConnection: 'Test connection',
    testing: 'Testing…',
    testHint:
      "We check this with a real serviceability lookup using your API key - nothing is booked. This can't confirm the pickup location nickname; RapidShyp only checks that when you book a shipment.",
    pickupLocationsFetched: 'Loaded your registered pickup locations below.',
    advanced: {
      trigger: 'Advanced',
      baseUrlLabel: 'API base URL',
      baseUrlHelp: 'Leave blank for production.',
    },
    rateLimited: 'Too many attempts. Wait a few minutes and try again.',
  },
  /** Laid out like Delhivery · Overview (Figma 928:11256). */
  overview: {
    title: 'Overview',
    subtitle: "Your RapidShyp account: wallet, today's parcels and where pickups happen.",
    notConnected: 'Not connected yet. Add your account details to start booking shipments.',
    connectCta: 'Connect your account',
    rechargeWallet: 'Recharge wallet',
    rechargeUrl: 'https://app.rapidshyp.com/',
    tiles: {
      wallet: 'Wallet',
      recharge: 'Recharge',
      lowAlert: (amount: string) => `Low-balance alert below ${amount}`,
      low: (amount: string) => `Below your ${amount} alert. Recharge before booking.`,
      notRecorded: 'Not recorded',
      notRecordedNote: 'RapidShyp does not share it. Enter it to get low-balance alerts.',
      update: 'Update',
      bookedToday: 'Booked today',
      charged: (amount: string) => `${amount} charged`,
      noneToday: 'Nothing booked yet today',
      inTransit: 'In transit',
      delayed: (n: number) => `${n} delayed`,
      noneDelayed: 'None past the promised date',
      rto: 'RTO this month',
      rtoOf: (percent: string, n: number) => `${percent} of ${n}`,
      noneThisMonth: 'Nothing booked this month',
    },
    recent: {
      title: 'Recent shipments',
      viewAll: 'View all',
      columns: { awb: 'AWB', order: 'Order', status: 'Status', updated: 'Updated' },
      empty: 'No RapidShyp shipments yet. Book one from Orders → Shipments.',
    },
    pickup: {
      title: 'Pickup locations',
      add: 'Add',
      default: 'Default',
      registered: 'registered',
      next: (when: string, n: number) =>
        `Next pickup: ${when} · ${n} ${n === 1 ? 'parcel' : 'parcels'}`,
      noNext: 'No pickup booked',
      empty:
        'No pickup location yet. Pick the nickname registered in RapidShyp on the Connect page.',
    },
    connection: {
      title: 'Connection',
      edit: 'Edit',
      storeName: 'Store name',
      apiKey: 'API key',
      works: 'works',
      saved: 'saved',
      tracking: 'Tracking updates',
      polled: 'Checked a few times a day',
      pickupName: 'Pickup location',
      unknown: 'Not set',
    },
    billBody:
      'RapidShyp may re-weigh parcels after pickup and charge the wallet again. Import its bill (.xlsx or .csv with AWB, Amount and Charged weight) to bring those charges into profit and Weight disputes.',
    walletDialog: {
      title: 'RapidShyp wallet balance',
      body: "RapidShyp doesn't share your balance over its API. Copy it from the RapidShyp panel so the low-balance alert works.",
      label: 'Balance',
      save: 'Save balance',
      saved: 'Balance saved',
    },
  },
  pickupLocationsPage: {
    title: 'Pickup locations',
    subtitle:
      'Where RapidShyp collects your parcels. Each name must match a pickup location nickname in RapidShyp exactly.',
    manage: 'Manage locations',
    changeDefault: 'Change on Connect',
    columns: {
      place: 'Location',
      registered: 'Name in RapidShyp',
      address: 'City and PIN code',
      next: 'Next pickup',
    },
    next: (when: string, n: number) => `${when} · ${n} ${n === 1 ? 'parcel' : 'parcels'}`,
    none: 'None booked',
    empty:
      'No pickup location yet. Pick the nickname registered in RapidShyp on the Connect page, or turn on courier pickup for a location.',
  },
}
