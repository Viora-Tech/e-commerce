/**
 * Copy for the Analytics pages laid out as Shopify's (2026-12-01): the slim top bar, the date
 * and compare pills, the dashboard cards with their definitions, the reports table, the report
 * page's controls and the live view panel.
 */
export const analyticsDashboardContent = {
  title: 'Analytics',
  refreshed: (time: string) => `Refreshed today at ${time}`,
  newExploration: 'New exploration',
  more: 'More actions',
  export: 'Export',
  print: 'Print',
  customize: 'Customize',
  done: 'Done',
  reset: 'Reset to default',
  hideCard: (title: string) => `Hide ${title}`,
  hidden: 'Hidden cards',
  showCard: (title: string) => `Show ${title}`,
  swapMetric: (title: string) => `Change ${title}`,
  noData: 'No data for this date range',
  loadFailed: 'Could not load analytics for these dates',
  compare: {
    label: 'Compare to',
    none: 'No comparison',
    previous: 'Previous period',
    year: 'Previous year',
  },
  /** Each dashboard card's title and the definition its title's tooltip shows. */
  cards: {
    totalSales: {
      title: 'Total sales over time',
      help: 'Gross sales minus discounts and returns, plus shipping. Cancelled orders are left out.',
    },
    breakdown: {
      title: 'Total sales breakdown',
      help: 'How gross sales become total sales in this range.',
    },
    channels: {
      title: 'Total sales by sales channel',
      help: 'Total sales split by where the order was placed.',
    },
    aov: {
      title: 'Average order value over time',
      help: 'Total sales divided by orders, per day.',
    },
    products: {
      title: 'Total sales by product',
      help: 'Line totals of each product sold in this range, best sellers first.',
    },
    sessions: {
      title: 'Sessions over time',
      help: 'Visits by real shoppers. A visit ends after 30 minutes idle; bots and your own visits are left out.',
    },
    conversion: {
      title: 'Conversion rate over time',
      help: 'Orders placed through the storefront divided by sessions.',
    },
    funnel: {
      title: 'Conversion rate breakdown',
      help: 'How many sessions added to cart, reached checkout and completed checkout.',
    },
    devices: {
      title: 'Sessions by device type',
      help: 'Visitors by the kind of device they browsed on.',
    },
    locations: {
      title: 'Sessions by location',
      help: 'Visitors by the country they browsed from.',
    },
    states: {
      title: 'Total sales by state',
      help: 'Total sales by the state each order ships to.',
    },
    referrers: {
      title: 'Sessions by referrer',
      help: 'Visitors by the site that sent them, direct visits named.',
    },
    pages: {
      title: 'Sessions by landing page',
      help: 'The pages visitors opened most.',
    },
    payments: {
      title: 'Total sales by payment method',
      help: 'Total sales split by how shoppers paid.',
    },
  },
  funnel: {
    sessions: 'Sessions',
    carts: 'Added to cart',
    checkouts: 'Reached checkout',
    orders: 'Completed checkout',
  },
  channels: { online: 'Online store' } as Record<string, string>,
  umamiOff: 'Connect Umami to see visitors here.',
  umamiSetUp: 'Set up',
  reportsList: {
    title: 'Reports',
    search: 'Search reports',
    sort: 'Sort',
    sortBy: { name: 'Name', category: 'Category', viewed: 'Last viewed', creator: 'Created by' },
    ascending: 'Oldest first',
    descending: 'Newest first',
    ascendingText: 'A to Z',
    descendingText: 'Z to A',
    columns: { name: 'Name', category: 'Category', viewed: 'Last viewed', creator: 'Created by' },
    custom: 'Custom',
    answer: 'AI answer',
    team: 'Your team',
    noMatch: 'No reports match your search',
    rename: 'Rename',
    remove: 'Delete',
    actions: (name: string) => `Actions for ${name}`,
  },
  reportPage: {
    controls: 'Controls',
    metrics: 'Metrics',
    dimensions: 'Dimensions',
    visualization: 'Visualization',
    line: 'Line',
    bar: 'Bar',
    save: 'Save report',
    snapshotDims: 'No dimension',
  },
  breakdownLines: {
    gross: 'Gross sales',
    discounts: 'Discounts',
    returns: 'Returns',
    net: 'Net sales',
    shipping: 'Shipping charges',
    tax: 'Taxes',
    total: 'Total sales',
  },
} as const
