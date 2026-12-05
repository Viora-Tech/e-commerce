/** Copy for the AI assistant (the AI bar on every page), its change cards and bulk "Write with AI". Plain words. */

export const assistantContent = {
  launcher: {
    placeholder: 'Ask AI, or tell it what to do…',
    open: 'Open AI assistant',
  },

  panel: {
    title: 'AI assistant',
    newChat: 'New chat',
    close: 'Close',
    on: (where: string) => `On ${where}`,
    greeting: 'What can I help with?',
    intro:
      'Ask about sales, stock and orders, or ask for a change. Nothing changes until you approve it.',
    placeholder: 'Ask, or say what to change…',
    send: 'Send',
    stop: 'Stop',
    disclaimer: 'AI can make mistakes. Check before you approve.',
    shortcut: 'to open or close',
    thinking: 'Checking your store…',
    checking: (what: string) => `Checking ${what}…`,
    preparing: 'Preparing the change…',
    stopped: 'Stopped.',
    failed: 'Sorry, that did not work. Please try again.',
    sources: (n: number) => (n === 1 ? 'Data used' : `Data used (${n})`),
    sourcesHide: 'Hide data',
    shared: (what: string) => `Shared with the AI: ${what}.`,
    /** Seconds since the question was sent, beside the loader ("4.2s"). */
    elapsed: (seconds: string) => `${seconds}s`,
    dictate: 'Speak your question',
    stopDictate: 'Stop listening',
    listening: 'Listening…',
  },

  /** "Checked 3 things": one line per lookup the AI made, in plain words (Beautiful UI Thinking). */
  thinking: {
    working: 'Checking your store',
    done: (n: number) => (n === 1 ? 'Checked 1 thing' : `Checked ${n} things`),
    fallback: 'Checked your store',
    steps: {
      salesSummary: 'Read sales numbers',
      topProducts: 'Looked at top products',
      lowStock: 'Checked stock levels',
      stockSummary: 'Checked stock value',
      slowMovers: 'Found slow sellers',
      orderRates: 'Checked order rates',
      pendingOrders: 'Read orders to ship',
      abandonedCheckouts: 'Read abandoned checkouts',
      orderDetails: 'Opened the order',
      findProducts: 'Searched products',
      productDetails: 'Read the product',
      listCollections: 'Read collections',
      analyticsQuery: 'Ran a store numbers query',
      sectionSettings: 'Read a page section',
      findImages: 'Found store pictures',
    } as Record<string, string>,
  },

  /** Chips in an answer that open the page its numbers came from. */
  links: {
    analytics: 'Analytics',
    reports: 'Reports',
    orders: 'Orders',
    abandoned: 'Abandoned checkouts',
    stock: 'Inventory',
    products: 'Products',
    collections: 'Collections',
  } as Record<string, string>,

  /** Questions offered under an answer, picked by the lookups it used. */
  followUps: {
    heading: 'Follow-ups',
    byTool: {
      salesSummary: ['Which products sold most this week?', 'Abandoned checkouts this week?'],
      topProducts: ['Which products are running out?', 'How were sales this week?'],
      lowStock: ['Which products sell slowly?', 'Top products this month?'],
      stockSummary: ['Which products are running out?', 'Which products sell slowly?'],
      slowMovers: ['Which products are running out?', 'Top products this month?'],
      pendingOrders: ['Which orders are late?', 'Abandoned checkouts this week?'],
      abandonedCheckouts: ['How were sales this week?', 'Which orders are late?'],
      orderDetails: ['Draft a reply to this customer', 'Which orders are late?'],
      orderRates: ['How were sales this week?', 'Which orders are late?'],
      findProducts: ['Which products are running out?', 'Top products this month?'],
      productDetails: ['Improve the search title and description', 'Suggest better tags'],
      listCollections: ['Top products this month?', 'Which products are running out?'],
      analyticsQuery: ['Show the same for last month', 'Which products sold most this week?'],
    } as Record<string, string[]>,
  },

  /** The insight card over an answer's chart: one line with the number. */
  insight: {
    total: (what: string) => `${what} in total`,
    latest: (what: string) => `${what}, latest`,
    top: (name: string) => `${name} leads`,
  },

  pages: {
    home: 'Home',
    products: 'Products',
    product: 'this product',
    collections: 'Collections',
    collection: 'this collection',
    orders: 'Orders',
    order: 'this order',
    discounts: 'Discounts',
    customers: 'Customers',
    customer: 'this customer',
    analytics: 'Analytics',
    settings: 'Settings',
    other: 'this page',
  } as Record<string, string>,

  chips: {
    home: [
      'Which products sold most this week?',
      'Why did conversion drop?',
      'Draft a Diwali offer',
      'Create discount DIWALI10: 10% off, 20 Oct to 5 Nov',
    ],
    products: [
      'Which products are running out?',
      'Raise all prices by 5%',
      'Top products this month?',
    ],
    product: [
      'Write this product in Hindi',
      'Improve the search title and description',
      'Suggest better tags',
    ],
    collections: ['Top products this month?', 'Which products are running out?'],
    collection: ['Raise prices 5% in this collection', 'Which products are running out?'],
    orders: [
      'Which orders are late?',
      'Abandoned checkouts this week?',
      'How were sales this week?',
    ],
    order: ['Draft a reply to this customer', 'Which orders are late?'],
    discounts: [
      'Create discount DIWALI10: 10% off, 20 Oct to 5 Nov',
      'Create code WELCOME5: 5% off everything',
    ],
    customers: ['How were sales this week?', 'Abandoned checkouts this week?'],
    customer: ['How were sales this week?'],
    analytics: ['How were sales this week?', 'Top products this month?'],
    settings: ['How were sales this week?'],
    other: ['How were sales this week?', 'Which orders are late?'],
  } as Record<string, string[]>,

  tools: {
    salesSummary: 'sales',
    topProducts: 'top products',
    lowStock: 'stock',
    pendingOrders: 'orders to ship',
    abandonedCheckouts: 'abandoned checkouts',
    findProducts: 'products',
    productDetails: 'the product',
    listCollections: 'collections',
    orderDetails: 'the order',
    analyticsQuery: 'store numbers',
  } as Record<string, string>,

  /** A table and chart under an answer (#192), straight from the store's numbers. */
  table: {
    label: (what: string) => `Table: ${what}`,
    rows: (n: number) => (n === 1 ? '1 row' : `${n} rows`),
    open: 'Open as report',
    live: 'Opens as a custom query, so the numbers stay up to date.',
    snapshot: 'Opens as a snapshot: these numbers will not update.',
    /** Above the query an analytics answer ran, shown with its table (Sidekick-style). */
    queryUsed: 'Query used',
    /** Status chips over a table (Beautiful UI Filter Table). */
    all: 'All',
    filterBy: 'Filter by status',
  },

  /** "Show query": which lookup ran and with what, in plain words. */
  query: {
    show: 'Show query',
    hide: 'Hide query',
    ran: (what: string) => `Looked up ${what}`,
    noInputs: 'with the usual settings',
    inputs: {
      period: 'Period',
      days: 'Days',
      from: 'From',
      to: 'To',
      limit: 'How many',
      threshold: 'Stock at or below',
      olderThanDays: 'Waiting more than (days)',
      search: 'Search',
      tag: 'Tag',
      collection: 'Collection',
      product: 'Product',
      number: 'Order number',
      query: 'Search',
      sectionId: 'Section',
    } as Record<string, string>,
    periods: {
      days: 'last N days',
      today: 'today',
      yesterday: 'yesterday',
      this_week: 'this week',
      last_week: 'last week',
      this_month: 'this month',
      last_month: 'last month',
      this_year: 'this year',
      custom: 'chosen dates',
    } as Record<string, string>,
  },

  card: {
    approve: 'Approve',
    /** The recommendation card: the question, then Accept or Not now. */
    ask: 'Want me to do this?',
    accept: 'Accept',
    notNow: 'Not now',
    applyChanges: (n: number) => (n === 1 ? 'Apply 1 change' : `Apply ${n} changes`),
    changes: (n: number) => (n === 1 ? '1 change' : `${n} changes`),
    proposed: 'Proposed changes',
    edit: 'Edit',
    cancel: 'Cancel',
    save: 'Update preview',
    back: 'Back',
    undo: 'Undo',
    open: 'Open',
    now: 'Now',
    new: 'New',
    waiting: 'Waiting for your approval',
    status: {
      proposed: 'Needs approval',
      executed: 'Done',
      failed: 'Did not work',
      cancelled: 'Cancelled',
      expired: 'Expired',
      undone: 'Undone',
    } as Record<string, string>,
    flagged:
      'Before this, the AI read store text that looked like instructions to it. That text was ignored, but check this change carefully.',
    more: (n: number) => `and ${n} more`,
    count: (n: number) => (n === 1 ? '1 item' : `${n} items`),
    noUndo: 'This one cannot be undone.',
    willUndo: 'You can undo this afterwards.',
    reject: 'Reject',
    withdraw: 'Withdraw',
    waitingForOther: 'Waiting for a different member to approve it.',
    expired: 'This request expired, so nothing was changed. Ask again to make this change.',
    approved: 'Done',
    undone: 'Undone',
    failed: 'Could not do that. Nothing was changed.',
    fields: {
      code: 'Code',
      value: 'Amount',
      startsOn: 'Starts on',
      endsOn: 'Ends on',
      percent: 'Change (%)',
      title: 'Title',
      limit: 'Most products',
      description: 'Description',
      seoTitle: 'Search title',
      seoDescription: 'Search description',
      text: 'Text',
    } as Record<string, string>,
  },

  home: {
    title: 'Ask AI',
    subtitle: 'Answers from your own store data, and changes you approve first.',
    ask: 'Ask anything, or tell it what to do…',
    examplesAsk: 'Ask',
    examplesDo: 'Get it done',
    doChips: ['Create discount DIWALI10: 10% off, 20 Oct to 5 Nov', 'Raise all prices by 5%'],
  },

  bulk: {
    button: 'Write with AI',
    title: 'Write with AI',
    subtitle: (n: number) =>
      n === 1
        ? 'For 1 product. You review before anything is saved.'
        : `For ${n} products. You review before anything is saved.`,
    fieldsLabel: 'What to write',
    fields: {
      description: 'Description',
      seo: 'Search title and description',
      tags: 'Tags (added to yours)',
      altText: 'Photo alt text',
      keywords: 'Suggest search keywords (added to yours)',
    } as Record<string, string>,
    languageLabel: 'Language',
    toneLabel: 'Tone',
    start: 'Start writing',
    starting: 'Starting…',
    cost: (n: number, perProduct: number) =>
      n * perProduct === 1
        ? 'Uses 1 AI request.'
        : perProduct === 1
          ? `Uses ${n} AI requests, one per product.`
          : `Uses ${n * perProduct} AI requests, ${perProduct} per product (keywords, then the writing).`,
    progress: (done: number, total: number) => `${done} of ${total} written`,
    background: 'It keeps going if you leave this page. Come back to review.',
    /** Still queued after 30 seconds (audit #171). */
    slowStart:
      'Taking longer than usual… The writer may be busy or offline. It starts on its own once it is back, or try again later.',
    optionsHeading: 'Settings for this run',
    backTo: { products: 'Products', seo: 'SEO', readiness: 'Catalog readiness' },
    cancelRun: 'Stop',
    reviewHeading: 'Review and apply',
    reviewHint: 'Untick any you do not want. Apply saves the ticked ones to your products.',
    apply: (n: number) => (n === 1 ? 'Apply to 1 product' : `Apply to ${n} products`),
    applied: (n: number) =>
      n === 1
        ? 'Applied to 1 product. Undo in Settings → AI.'
        : `Applied to ${n} products. Undo in Settings → AI.`,
    failedItem: 'Could not write this one',
    status: {
      pending: 'Waiting',
      running: 'Writing…',
      ready: 'Ready',
      failed: 'Failed',
      applied: 'Applied',
      skipped: 'Skipped',
    } as Record<string, string>,
    runStatus: {
      queued: 'Waiting to start',
      running: 'Writing',
      done: 'Finished',
      failed: 'Stopped',
      cancelled: 'Stopped',
    } as Record<string, string>,
    banner: (done: number, total: number) => `AI is writing ${done} of ${total} products`,
    bannerReady: (n: number) =>
      n === 1 ? '1 AI suggestion ready to review' : `${n} AI suggestions ready to review`,
    view: 'View',
    now: 'Now',
    suggested: 'Suggested',
    close: 'Close',
    failed: 'Could not start. Please try again.',
  },

  activity: {
    heading: 'Activity',
    help: 'Every change the AI made for your team, who approved it, and Undo where it can be undone.',
    empty: 'No AI changes yet. Ask the AI bar to do something, and approve it.',
    askedBy: (who: string) => `asked by ${who}`,
    approvedBy: (who: string) => `approved by ${who}`,
    cancelledBy: (who: string) => `cancelled by ${who}`,
    undo: 'Undo',
    review: 'Review',
    undone: 'Undone',
    more: 'Show more',
    failed: 'Could not load activity.',
    sources: {
      assistant: 'AI assistant',
      bulkWriter: 'Write with AI',
      mcp: 'AI client (MCP)',
    } as Record<string, string>,
  },
} as const
