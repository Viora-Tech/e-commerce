import { siteConfig } from '@commerce/config/site'

/** Copy for Sales channels → Agentic, laid out like Shopify's Agentic app home (1 Dec 2026). */
export const agenticHomeContent = {
  section: 'Agentic sales',
  more: 'More actions',
  menu: {
    connect: 'Connect an agent',
    controls: 'Controls',
    readiness: 'Catalog readiness',
    knowledge: 'Knowledge base',
  },
  headline: {
    waiting:
      'Agent checkout isn’t open in India yet, but AI assistants may still show your products',
    live: (names: string) => `Your products are live on ${names}`,
  },
  getReady: 'Get ready for agentic sales',
  review: 'Review',
  done: 'Done',
  todo: 'To do',
  terms:
    'Agents only see what you allow in Controls. Orders from agents land in Orders like any other order.',
  channels: {
    heading: 'Channels',
    settings: 'Channel settings',
    settingsBody:
      'Checkout inside ChatGPT, Google AI Mode, Perplexity and Copilot opens in India later. You don’t need to apply: your store is listed when each one opens here.',
    controls: 'Open controls',
    other: 'Other channels',
    otherTip:
      'Other AI assistants read your store through llms.txt and the agent endpoint, and can show your products to shoppers.',
    sessionsNote: 'Last 30 days',
    productsVisible: 'Products visible',
    orders: 'Orders',
    none: '—',
  },
  sources: {
    heading: 'Sources',
    catalog: `${siteConfig.brand.name} catalog`,
    products: (n: string) => `${n} products`,
    knowledge: 'Knowledge base',
    knowledgeCount: (published: number, total: number) => `${published} of ${total} published`,
    score: 'AI-ready score',
    scoreOf: (score: number) => `${score}/100`,
    ready: 'Ready',
    needsWork: 'Needs work',
    scoreBody: (issues: number) =>
      issues === 0
        ? 'Agents can read and match every live product.'
        : `${issues} issues make some products harder for agents to read or match.`,
    scoreAction: 'Review your product data',
    endpoint: 'Agent endpoint',
    endpointValue: '/api/mcp',
  },
  period: {
    heading: 'Last 30 days',
    orders: 'Orders',
    sales: 'Sales',
  },
} as const
