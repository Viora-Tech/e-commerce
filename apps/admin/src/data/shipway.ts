/** Copy for the Shipway app (Apps → Shipway); Hindi in `data/hi/shipway.ts`. */
export const shipwayAppContent = {
  connect: {
    title: 'Connect Shipway',
    intro: 'Follow the three steps below to link your Shipway account. It takes about a minute.',
    dashboardUrl: 'https://app.shipway.com/',
    signupUrl: 'https://app.shipway.com/register',
    openDashboard: 'Open Shipway',
    noAccount: "Don't have a Shipway account?",
    signUp: 'Sign up',
    steps: {
      one: {
        title: 'Find your License Key',
        body: 'In Shipway, open Profile, then Manage profile. Copy the License Key shown there.',
      },
      two: {
        title: 'Keep it safe',
        body: 'Your email and License Key are all it takes to book on your account, so keep them in a password manager and never share them in chat.',
        warning:
          'Shipway has no test mode: every booking made here is a real parcel, charged to your Shipway wallet.',
      },
      three: {
        title: 'Paste it below',
        body: 'Fill in the fields, then use "Test connection". It also loads your Shipway warehouses so you can pick the pickup one.',
      },
    },
    stepDone: 'Done',
    stepLabel: (n: number) => `Step ${n}`,
    fields: {
      email: {
        label: 'Shipway email',
        help: 'The email you sign in to Shipway with.',
      },
      licenseKey: {
        label: 'License Key',
        help: 'From Shipway → Profile → Manage profile.',
      },
      warehouseId: {
        label: 'Pickup warehouse ID',
        help: 'The Shipway warehouse your parcels are collected from. Test connection lists them.',
        helpWithLocations: 'Pick the Shipway warehouse this store ships from.',
      },
      returnWarehouseId: {
        label: 'Return warehouse ID',
        help: 'Where returned and RTO parcels go. Leave blank to use the pickup warehouse.',
      },
      originPincode: {
        label: 'Origin PIN code',
        help: 'The 6-digit PIN code of your pickup warehouse, used for rates.',
      },
    },
    warehousesFetched: 'Loaded your Shipway warehouses below.',
    testConnection: 'Test connection',
    testing: 'Testing…',
    testHint:
      'We check this with a PIN code lookup on your own PIN code and read your warehouses. Nothing is booked.',
    advanced: {
      trigger: 'Advanced',
      baseUrlLabel: 'API base URL',
      baseUrlHelp: 'Leave blank.',
      webhookSecretLabel: 'Webhook token',
      webhookSecretHelp:
        'Needed for instant tracking updates. Type any long random text here, then add it to the end of the webhook address below as ?token=your-text. Shipway sends no signature, so a push without this token is refused.',
      webhookUrlLabel: 'Tracking webhook URL',
      webhookNeedsDomain:
        'Webhooks only work once your store is live on a public domain; Shipway cannot reach localhost or a preview URL.',
    },
    rateLimited: 'Too many attempts. Wait a few minutes and try again.',
  },
  overview: {
    title: 'Shipway',
    subtitle: 'Rates, bookings, labels, pickups, returns and tracking across Shipway’s couriers.',
    notConnected: 'Not connected yet. Add your account details to start booking shipments.',
    connectCta: 'Connect your account',
    connected: 'Connected',
    connectedAndTested: 'Connected ✓ tested',
    goToShipments: 'Open the Shipments workspace',
    goToShipmentsHelp: 'Book, track and manage every Shipway shipment from Orders → Shipments.',
    capabilitiesHeading: 'What this app can do',
    capabilities: {
      serviceability: 'Check if a PIN code is deliverable',
      rates: 'Live price for every Shipway courier at checkout and in Create shipment',
      create_shipment: 'Book a shipment and get its AWB and label in one step',
      label: 'Print the shipping label',
      pickup: 'Book a pickup for your parcels, one per courier',
      manifest: 'Manifest booked orders before the pickup',
      tracking: 'Track scans automatically, a few times a day',
      webhook: 'Get near-instant tracking updates if you add the webhook',
      cancel: 'Cancel a shipment before it is picked up',
      reverse_pickup: 'Book a courier pickup for a customer return',
    } as Record<string, string>,
    notYetSupported: 'Not yet available for Shipway',
    notYetSupportedItems: [
      'Delivery days (Shipway’s rates give none; checkout uses your own transit days)',
      'Failed delivery (NDR) actions from this app (use the Shipway panel for now)',
      'Wallet balance and the billed charge per parcel',
    ],
    insuranceTitle: 'Insurance',
    insuranceBody:
      'Shipway insures parcels booked through its API on its own. A parcel worth up to ₹2,500 is covered free. Above that, Shipway charges about 0.75% of the full value plus 18% GST, for parcels worth up to ₹50,000. Delivery options shows this as an estimate; check the charge on your first Shipway bills.',
    webhookUrlLabel: 'Tracking webhook URL',
    webhookWhere: 'Paste into Shipway → Track → Tracking Webhooks',
    webhookUrlHelp:
      'Replace YOUR-WEBHOOK-TOKEN with the webhook token you typed on the Connect page (Advanced), then paste the whole address into Shipway. Every push is checked against Shipway’s tracking before anything changes.',
    webhookTokenPlaceholder: 'YOUR-WEBHOOK-TOKEN',
    copied: 'Copied',
  },
}
