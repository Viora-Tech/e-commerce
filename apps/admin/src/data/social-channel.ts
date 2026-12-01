/** Copy for Sales channels › Social media (Meta, Google), in Shopify's channel-app layout (1 Dec 2026). */
export const socialChannelContent = {
  section: 'Social media',
  more: 'More actions',
  menu: {
    readiness: 'Catalog readiness',
    manage: 'Manage connection',
    request: 'View request',
  },
  setup: {
    heading: (name: string) => `Set up ${name}`,
    products: {
      title: 'Get every product approved',
      body: (n: number) =>
        n === 0
          ? 'No problems found in your catalog.'
          : `${n} problems to fix before the first sync.`,
      action: 'Review',
    },
    connect: {
      title: (partner: string) => `Connect your ${partner} account`,
      body: (partner: string) => `Sign in with ${partner} and choose what it can see.`,
      done: 'Connected. Waiting on the partner’s approval.',
      action: 'Connect',
    },
    share: {
      title: 'Share your catalog',
      body: (n: number) => `Your ${n} active products sync once the account is approved.`,
    },
  },
  performance: 'Last 30 days',
  about: 'About',
} as const
