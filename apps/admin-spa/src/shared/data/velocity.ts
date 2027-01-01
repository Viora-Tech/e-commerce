/** Copy for the Velocity app (Apps → Velocity): pay later (BNPL), connected directly. */
export const velocityAppContent = {
  connect: {
    title: 'Connect Velocity',
    /** The name in "Extra charge for Velocity" and its default label. */
    feeName: 'Velocity',
    feeLabel: 'Platform fee',
    feeIntro:
      'A platform fee for paying with Velocity. Shoppers see it beside Velocity at checkout, and it is added to the order total. A negative amount is a discount.',
    intro:
      'Let shoppers pay a small part now and the rest in 3, 4 or 6 easy parts. Velocity shows at checkout as its own way to pay, only to shoppers it can approve.',
    signupUrl: 'https://velocity.in/',
    openSignup: 'Open Velocity',
    markSent: 'I have sent both',
    steps: {
      one: {
        title: 'Get your Velocity details',
        body: 'Velocity gives you a Merchant ID, an API key and an API secret when they set up your account. Staging details come first; live ones after Velocity approves your business.',
        note: 'Your Velocity account manager sends them by email. They are not on a sign-up page.',
      },
      two: {
        title: 'Send Velocity two things',
        body: 'Email your Velocity account manager the payment updates URL and the webhook secret below. Then press "I have sent both".',
      },
      three: {
        title: 'Paste your details below',
        body: 'Pick Sandbox or Live to match them, fill in the boxes, then press "Test connection".',
      },
    },
    mode: {
      label: 'Mode',
      test: 'Sandbox',
      live: 'Live',
      help: {
        test: 'Using Velocity\'s staging. No real money moves. Use your staging details here. Only your staff see Velocity on the shop: open it with "Sign in as customer" on a customer\'s page. Orders are marked as test.',
        live: 'Using your live Velocity account. Real plans from real shoppers.',
      },
    },
    fields: {
      merchantId: {
        label: 'Merchant ID',
        help: 'The merchant identifier Velocity gave you.',
      },
      apiKey: {
        label: 'API key',
        help: 'From Velocity. It is also put on the link that sends a shopper to Velocity.',
      },
      apiSecret: {
        label: 'API secret',
        help: 'From Velocity. Keep it private: we store it locked and never show it again.',
      },
      webhookSecret: {
        label: 'Webhook secret',
        help: 'A long random secret you make up and send to Velocity. Velocity signs every payment update with it, and we refuse updates without it.',
      },
      emiType: {
        label: 'Plan shown to shoppers',
        help: 'How many parts the shopper pays in. Use the plan Velocity agreed with you. Product pages show it as “Pay in 3 of ₹X with Velocity” when Velocity is on in the EMI & offers app.',
      },
      minOrderRupees: {
        label: 'Smallest order (optional)',
        help: 'In whole rupees. Below this, Velocity is not offered on product pages or at checkout. Leave empty for no limit.',
      },
      maxOrderRupees: {
        label: 'Largest order (optional)',
        help: 'In whole rupees. Above this, Velocity is not offered on product pages or at checkout. Leave empty for no limit.',
      },
    },
    plans: {
      pay_in_3: 'Pay in 3',
      pay_in_4: 'Pay in 4',
      pay_in_6: 'Pay in 6',
    },
    testConnection: 'Test connection',
    testing: 'Testing…',
    testHint:
      'We ask Velocity about an order that does not exist. Nothing is created and no money moves. This checks the Merchant ID, API key and API secret.',
    rateLimited: 'Too many attempts. Wait a few minutes and try again.',
    saveLabel: 'Save and turn on',
    saved: 'Velocity is on',
    saveFailed: 'Could not save',
    unsaved: 'Unsaved changes',
    discard: 'Discard',
    setup: {
      heading: 'What to send Velocity',
      intro:
        'Velocity sets these up on their side. Until they add the URL and the secret, payment updates do not reach your store.',
      webhookLabel: 'Payment updates URL',
      webhookHelp:
        'Velocity sends every payment result here. Your store must be on a public web address; localhost does not work.',
      secretLabel: 'Webhook secret',
      secretHelp:
        'Send Velocity the same secret you typed in the Webhook secret box above, over email or another private channel. Never share it in a public place.',
    },
  },
  overview: {
    title: 'Velocity',
    subtitle: 'Pay later in 3, 4 or 6 easy parts.',
    notConnected: 'Not connected yet. Add your Velocity details to offer pay later at checkout.',
    connectCta: 'Connect your account',
    connected: 'Connected',
    connectedAndTested: 'Connected ✓ tested',
    mode: { test: 'Sandbox', live: 'Live' },
    sandboxNote: 'Sandbox: only your staff see Velocity at checkout. Orders are marked as test.',
    manage: 'Change details or settings',
    paymentsCta: 'Open Settings → Payments',
    capabilitiesHeading: 'What this app can do',
    capabilities: [
      'Show "Velocity · Pay later in easy parts" at checkout',
      'Mark shoppers Velocity would turn down, before they pick it',
      'Mark the order paid once Velocity confirms the plan',
      'Check Velocity for the latest status when an update is late',
      'Refund all or part of an order from the order page',
    ],
    limitsHeading: 'Good to know',
    limits: [
      'Shoppers need a 10-digit Indian mobile number; orders in other currencies do not show Velocity.',
      'Velocity decides who gets a plan; the shopper finishes on Velocity’s page.',
      'Velocity must add your payment updates URL and webhook secret before its updates reach your store.',
      'This app has not been tried end to end on a live store yet.',
    ],
  },
}
