import { siteConfig } from '@commerce/config/site'

/** Copy for Growth laid out like Shopify's: the overview, Attribution, Autopilot and the Campaigns tabs. */

/** The merchant guide's Autopilot page ("Learn more"). */
export const AUTOPILOT_DOCS_URL = `${siteConfig.urls.docs}/merchant-guide/growth/autopilot`

export const growthHomeContent = {
  title: 'Growth',
  hero: {
    /** Shopify's hero headline. */
    title: 'Run your marketing on autopilot',
    dismiss: 'Dismiss',
    body: 'Campaign Autopilot plans campaigns for your store on email, from cart reminders to festive sales, and keeps refining the plan while you stay in control.',
    on: 'Autopilot is on. Proposed campaigns wait for your approval.',
    waiting: (n: number) =>
      `${n} ${n === 1 ? 'campaign is' : 'campaigns are'} waiting for your approval.`,
    getStarted: 'Get started',
    review: 'Review proposals',
    learnMore: 'Learn more',
    illustration: 'Sales by channel',
  },
  performance: {
    title: 'Marketing performance',
    viewDetails: 'View details',
    loadFailed: 'Could not load growth for these dates',
  },
  attributed: {
    label: 'Sales attributed to marketing',
    help: 'Orders whose last non-direct visit in the 30 days before buying came from a channel, link or campaign. Dotted: the period before.',
    ofTotal: (total: string) => `of ${total} total store sales`,
    current: 'This period',
    previous: 'Previous period',
    empty: 'No marketing sales yet in this period',
    daily: 'Daily',
    weekly: 'Weekly',
  },
  sessions: {
    label: 'Sessions over time',
    help: 'Visits to your store, day by day, from every source. Dotted: the period before.',
    current: 'This period',
    previous: 'Previous period',
    empty: 'No sessions yet in this period',
  },
  channels: {
    label: 'Top performing marketing channels',
    viewAll: 'View all',
    help: 'The channels that brought the most sales or sessions in this period.',
    metrics: { sales: 'Sales', sessions: 'Sessions' },
    empty: 'No channel activity yet in this period',
  },
  traffic: {
    label: 'Sessions by traffic type',
    help: 'Direct: typed in or bookmarked. Paid: ads (paid search, paid social). Organic: search, social, email, WhatsApp, AI assistants and referrals. Unknown: visits we could not place.',
    types: { direct: 'Direct', paid: 'Paid', organic: 'Organic', unknown: 'Unknown' },
    empty: 'No sessions yet in this period',
  },
  sources: {
    sessions: (n: string) => `${n} sessions`,
    orderValue: (orders: string, rate: string) =>
      `Order value for ${orders} at ${rate} conversion rate.`,
    orders: (n: number, formatted: string) => `${formatted} ${n === 1 ? 'order' : 'orders'}`,
    help: 'Sessions, and the value of orders whose last non-direct visit came from this source.',
    empty: 'Your top sources show up here once shoppers start arriving.',
  },
  autopilotStrip: {
    title: 'Campaign Autopilot',
    off: 'Turn on Autopilot to plan campaigns for cart recovery, new products, win-back and festive sales.',
    on: (n: number) =>
      n === 0
        ? 'Autopilot is on. Nothing is waiting for approval right now.'
        : `Autopilot is on. ${n} proposed ${n === 1 ? 'campaign is' : 'campaigns are'} waiting for you.`,
    getStarted: 'Get started',
    open: 'Open Autopilot',
  },
  recent: {
    title: 'Recent campaigns',
    viewAll: 'View all',
    automations: 'Marketing automations',
    columns: {
      campaign: 'Campaign',
      updated: 'Updated',
      created: 'Created',
      sessions: 'Sessions (YTD)',
      sales: 'Sales (YTD)',
    },
    help: {
      sessions: 'Visits since 1 January that carried this campaign (its link, button or tag).',
      sales: 'Orders since 1 January credited to this campaign.',
    },
    empty: 'No campaigns yet. Create one, or tag a tracking link with a campaign name.',
    create: 'Create campaign',
  },
  /** Growth's Google Search card (#1022), from the Google Search Console app. */
  google: {
    title: 'Google Search',
    summary: 'How shoppers find your store on Google: clicks, views and the searches they used.',
    window: (days: number) => `Last ${days} days Google has, compared with the ${days} before`,
    open: 'Open Search Console',
    setup: {
      'not-installed': {
        body: 'Install the Google Search Console app to see your Google clicks and searches here.',
        action: 'Install app',
      },
      'not-connected': {
        body: 'Connect your Google account to see your Google clicks and searches here.',
        action: 'Connect Google',
      },
      'no-property': {
        body: 'Pick which Search Console property is your store to see its numbers here.',
        action: 'Pick property',
      },
      pending: {
        body: 'Google is sending your numbers. The first sync can take a few minutes.',
        action: 'Open Search Console',
      },
    },
  },
} as const

export const growthAttributionContent = {
  title: 'Attribution',
  loadFailed: 'Could not load attribution for these dates',
  /** Shopify's attribution model pill and menu; we credit by one model only. */
  model: {
    title: 'Attribution model',
    rule: 'Last non-direct click',
    ruleBody: 'Direct is ignored, 100% credit given to the last channel clicked',
    window: 'A 30-day attribution window applies.',
    untracked: 'Orders with no tracked visit (imports, drafts, API) count as not tracked.',
  },
  /** Shopify's four tiles, every order and session from any source. */
  tiles: {
    total_sales: {
      label: 'Total sales',
      help: 'Order totals of every order placed in the range, from any source.',
    },
    orders: { label: 'Orders', help: 'Every order placed in the range, from any source.' },
    aov: { label: 'Average order value', help: 'Total sales divided by orders.' },
    sessions: { label: 'Sessions', help: 'Visits to your store from every source.' },
  },
  funnel: {
    title: 'From visit to order',
    body: 'How many visitors added to cart, reached checkout and ordered in this period.',
    visits: 'Visits',
    addedToCart: 'Added to cart',
    reachedCheckout: 'Reached checkout',
    ordered: 'Ordered',
    ofPrevious: (pct: string) => `${pct} of the step before`,
    empty: 'No visits tracked in this period yet.',
  },
} as const

export const growthCampaignTabsContent = {
  title: 'Campaigns',
  tabs: { campaigns: 'Campaigns', links: 'Tracking links' },
  automations: 'Marketing automations',
  columns: { sessions: 'Sessions (YTD)', sales: 'Sales (YTD)' },
  tracked: {
    title: 'Campaigns from tracking links',
    subtitle:
      'Visits and orders tagged with a campaign name (utm_campaign) on your links and ads, since 1 January.',
    columns: {
      campaign: 'Campaign',
      links: 'Links',
      sessions: 'Sessions',
      orders: 'Orders',
      sales: 'Sales',
      updated: 'Last activity',
    },
  },
} as const

export const growthAutopilotContent = {
  title: 'Campaign Autopilot',
  /** Shopify's big status line; the words between ** are drawn bold. */
  headline: {
    on: 'Autopilot is planning email campaigns from your store’s **carts**, **products**, **customers** and the **festival calendar**. Nothing is sent until you approve it.',
    off: 'Turn on Autopilot and it plans email campaigns from your store’s **carts**, **products**, **customers** and the **festival calendar**, while you stay in control.',
  },
  sections: {
    activity: 'Activity',
    configuration: 'Configuration',
    connect: 'Connect to a channel',
  },
  status: {
    on: 'On',
    off: 'Off',
    toggle: 'Autopilot',
    turnedOn: 'Autopilot is on',
    turnedOff: 'Autopilot is off',
  },
  settings: {
    title: 'Goals and limits',
    subtitle: 'What Autopilot works towards, and the most it may plan in any seven days.',
    goalsLabel: 'Goals',
    goals: {
      recover_carts: {
        label: 'Recover carts',
        body: 'Switch on abandoned-checkout reminders when carts are left.',
      },
      new_products: {
        label: 'Launch new products',
        body: 'Email subscribers about products added in the last 14 days.',
      },
      win_back: {
        label: 'Win back customers',
        body: 'Bring back customers with no order in 90 days.',
      },
      festive: {
        label: 'Festive sales',
        body: 'A campaign a few days before Diwali, Holi, Raksha Bandhan and other sale days.',
      },
    },
    budgetLabel: 'Budget',
    messages: 'Emails per week',
    messagesHelp: 'Campaigns that would go past this are not planned.',
    campaigns: 'Campaigns per week',
    discount: 'Largest discount (%)',
    discountHelp:
      '0 means Autopilot never offers a code. Codes work once per customer for 14 days.',
    save: 'Save',
    saved: 'Autopilot settings saved',
  },
  proposals: {
    title: 'Proposed campaigns',
    subtitle: 'Each one is a draft you can open and edit. Approve to schedule it, or dismiss it.',
    plan: 'Plan campaigns',
    planning: 'Planning…',
    planned: (n: number) =>
      n === 0 ? 'Nothing new to plan right now' : `${n} new ${n === 1 ? 'proposal' : 'proposals'}`,
    lastPlanned: 'Last planned',
    offHint: 'Turn Autopilot on to plan campaigns.',
    empty:
      'No proposals yet. Choose Plan campaigns and Autopilot looks at your carts, products, customers and the festival calendar.',
    approve: 'Approve & schedule',
    turnOn: 'Approve & turn on',
    dismiss: 'Dismiss',
    open: 'Open draft',
    approved: 'Scheduled. It goes out at the time shown.',
    automationOn: 'Cart reminders are on',
    dismissed: 'Proposal dismissed',
    aiWritten: 'Written with AI',
    template: 'Built-in template',
    sendAt: (when: string) => `Sends ${when}`,
    audience: (n: string) => `${n} recipients`,
    discount: (pct: number) => `${pct}% off code`,
    noDiscount: 'No discount',
    allSubscribers: 'All subscribers',
    statuses: { proposed: 'Waiting', scheduled: 'Approved', dismissed: 'Dismissed' },
    goals: {
      recover_carts: {
        title: 'Turn on abandoned-checkout reminders',
        reason: (carts: string, value: string) =>
          `${carts} checkouts worth ${value} were left in the last 7 days and no reminder goes out.`,
      },
      new_products: {
        title: 'Announce new products',
        reason: (products: string) => `${products} new products were added in the last 14 days.`,
      },
      win_back: {
        title: 'Win back customers',
        reason: (customers: string) =>
          `${customers} subscribed customers have not ordered in 90 days.`,
      },
      festive: {
        title: 'Festive sale',
        reason: (festival: string) =>
          `${festival} is coming up. Shoppers plan their buying a few days before.`,
      },
    },
  },
  ads: {
    title: 'Ad channels',
    subtitle:
      'Autopilot will also move ad budget between channels once your ad accounts are connected.',
    meta: 'Meta (Facebook & Instagram)',
    google: 'Google Ads',
    soon: {
      meta: 'Coming with the Facebook & Instagram app',
      google: 'Coming with the Google app',
    },
  },
  learnMore: 'How Autopilot works',
  failed: 'That did not work. Please try again.',
} as const
