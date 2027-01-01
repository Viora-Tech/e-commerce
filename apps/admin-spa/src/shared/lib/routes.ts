/**
 * Every admin URL, once. Navigation data, links and redirects read from here instead of
 * spelling "/orders/..." out, so a path moves in one place and the compiler finds every user.
 * Mirrors `src/app/(admin)`: add the route here when you add a page. The `routes` sweep fails
 * on a NEW hardcoded admin href (docs/guardrails.md).
 */

const id = (value: string): string => encodeURIComponent(value)

/** The Meta surfaces (`META_CHANNELS` in @commerce/core), kept here so routes import nothing. */
const META_SURFACES = ['facebook', 'instagram', 'whatsapp']

/**
 * A `?next=` worth following: a path on this admin only (`/oauth/authorize?…`), never another
 * site (`//evil.com`, a backslash, `https://…`). Anything else is null.
 */
export function safeNext(value: string | string[] | undefined): string | null {
  if (typeof value !== 'string') return null
  // Browsers drop tabs and newlines and read `\` as `/`, so `/\t/evil.com` is `//evil.com`.
  const unsafe = [...value].some((c) => c === '\\' || c.charCodeAt(0) < 32)
  if (!value.startsWith('/') || value.startsWith('//') || unsafe) return null
  return value
}

/** A full URL outside the admin (the App Store website): open it in a new tab, not the router. */
export const isExternalHref = (href: string) => /^https?:\/\//.test(href)

/** Where Products → Write with AI was opened from: its back link and Close lead there. */
export type BulkWriteFrom = 'products' | 'seo' | 'readiness'

type BulkWriteTarget = {
  ids?: string[]
  job?: string
  fields?: string[]
  from?: BulkWriteFrom
}

export const routes = {
  home: () => '/',
  /** `next`: where to go after signing in (an OAuth consent page); see `safeNext`. */
  login: (next?: string) => (next ? `/login?next=${id(next)}` : '/login'),
  /** The consent page an MCP client opens to sign in ("Allow Claude to use Waimers?"). */
  oauthAuthorize: () => '/oauth/authorize',
  onboarding: () => '/onboarding',
  selectStore: () => '/select-store',
  acceptInvitation: (invitationId: string) => `/accept-invitation/${id(invitationId)}`,

  account: {
    /** Profile: the page the account menu's "Account" opens. */
    home: () => '/account',
    security: () => '/account/security',
    sessions: () => '/account/sessions',
    notifications: () => '/account/notifications',
    stores: () => '/account/stores',
    language: () => '/account/language',
    appearance: () => '/account/appearance',
    /** "Report a bug" reports and what happened to each (test server only). */
    bugReports: () => '/account/bug-reports',
  },

  orders: {
    list: () => '/orders',
    detail: (orderId: string) => `/orders/${id(orderId)}`,
    /** `parcelId`: start on that parcel (a Part 2 still to book). */
    ship: (orderId: string, parcelId?: string) =>
      `/orders/${id(orderId)}/ship${parcelId ? `?parcel=${id(parcelId)}` : ''}`,
    /** Edit a placed order's items, shipping and discount (review, then save). */
    edit: (orderId: string) => `/orders/${id(orderId)}/edit`,
    /** An order opened from Shipments: Create shipment until it is booked, then the order page
     *  at its shipment card. Under /orders/shipments so the sidebar keeps Shipments lit. */
    shipment: (orderId: string, parcelId?: string) =>
      `/orders/shipments/${id(orderId)}${parcelId ? `?parcel=${id(parcelId)}` : ''}`,
    bulkEdit: () => '/orders/bulk-edit',
    /** Packing slips for these orders, one per page, printed straight away. */
    packingSlips: (orderIds: string[]) => `/orders/packing-slips?ids=${orderIds.map(id).join(',')}`,
    /** The print view for one template kind (`packing_slip`, `pick_list`, `invoice`). */
    printDocuments: (kind: string, orderIds: string[]) =>
      `/orders/packing-slips?doc=${id(kind)}&ids=${orderIds.map(id).join(',')}`,
    drafts: () => '/orders/drafts',
    /** With a customer: the draft starts with them filled in ("Create order" on their page). */
    newDraft: (customerId?: string) =>
      customerId ? `/orders/drafts/new?customer=${id(customerId)}` : '/orders/drafts/new',
    draft: (draftId: string) => `/orders/drafts/${id(draftId)}`,
    abandonedCheckouts: () => '/orders/abandoned-checkouts',
    abandonedCheckout: (cartId: string) => `/orders/abandoned-checkouts/${id(cartId)}`,
    shipments: () => '/orders/shipments',
    /** One courier's parcels in the Shipments workspace (`?courier=`), on a booked tab; the
     *  courier apps link here instead of keeping a copy of the list (owner, 18 Nov 2026). */
    courierShipments: (courier: string, tab = 'inTransit') =>
      `/orders/shipments?tab=${tab}&courier=${encodeURIComponent(courier)}`,
    /** Pickups and manifests for booked parcels. */
    shipmentPickups: () => '/orders/shipments/pickups',
    /** Deliveries the courier could not make (NDR). */
    shipmentProblems: () => '/orders/shipments/attention',
    /** Parcels the courier re-charged (re-weighed): raise a weight dispute per AWB. */
    shipmentWeightDisputes: () => '/orders/shipments/weight-disputes',
    returns: () => '/orders/returns',
    returnDetail: (returnId: string) => `/orders/returns/${id(returnId)}`,
    /** Warranty claims waiting for a brand's answer. */
    brandClaims: () => '/orders/returns/brand-claims',
    /** `from` starts it on that order, with the serial filled in (a unit's own page). */
    newWarrantyClaim: (from?: { orderId: string; variantId: string; serial: string }) =>
      from
        ? `/orders/returns/new-claim?${new URLSearchParams({ order: from.orderId, variant: from.variantId, serial: from.serial })}`
        : '/orders/returns/new-claim',
  },

  products: {
    list: () => '/products',
    new: () => '/products/new',
    /** The bulk editor for `productIds`; `focus: 'stock'` opens on the stock columns (#1033). */
    bulkEdit: (productIds: string[], stock?: { reason: string }) =>
      `/products/bulk-edit?ids=${productIds.map(id).join(',')}${
        stock ? `&focus=stock&reason=${encodeURIComponent(stock.reason)}` : ''
      }`,
    /** Write with AI for many products: a new run for `ids`, or the run `job`. */
    bulkWrite: ({ ids, job, fields, from }: BulkWriteTarget) => {
      const q = new URLSearchParams()
      if (ids?.length) q.set('ids', ids.join(','))
      if (job) q.set('job', job)
      if (fields?.length) q.set('fields', fields.join(','))
      if (from && from !== 'products') q.set('from', from)
      const s = q.toString()
      return s ? `/products/bulk-write?${s}` : '/products/bulk-write'
    },
    detail: (productId: string) => `/products/${id(productId)}`,
    /** One variant's own page (Shopify-style): every field it carries and its metafields. */
    variant: (productId: string, variantId: string) =>
      `/products/${id(productId)}/variants/${id(variantId)}`,
    collections: () => '/products/collections',
    newCollection: () => '/products/collections/new',
    collection: (collectionId: string) => `/products/collections/${id(collectionId)}`,
    giftCards: () => '/products/gift-cards',
    newGiftCard: () => '/products/gift-cards/new',
    newGiftCardProduct: () => '/products/gift-cards/products/new',
    giftCard: (giftCardId: string) => `/products/gift-cards/${id(giftCardId)}`,
    /** Products › Pre-orders: the overview, then each campaign (#141, #142). */
    preorders: () => '/products/preorders',
    newPreorderCampaign: () => '/products/preorders/campaigns/new',
    preorderCampaign: (campaignId: string) => `/products/preorders/campaigns/${id(campaignId)}`,
  },

  /** Buying and moving stock: inventory, purchase orders, inbound shipments, suppliers, transfers. */
  stock: {
    home: () => '/stock',
    inventory: () => '/stock/inventory',
    /** Every unit scanned in and where it is now. */
    serialNumbers: () => '/stock/serial-numbers',
    serialNumber: (unitId: string) => `/stock/serial-numbers/${id(unitId)}`,
    purchaseOrders: () => '/stock/purchase-orders',
    newPurchaseOrder: () => '/stock/purchase-orders/new',
    purchaseOrder: (purchaseOrderId: string) => `/stock/purchase-orders/${id(purchaseOrderId)}`,
    transfers: () => '/stock/transfers',
    newTransfer: () => '/stock/transfers/new',
    transfer: (transferId: string) => `/stock/transfers/${id(transferId)}`,
    suppliers: () => '/stock/suppliers',
    newSupplier: () => '/stock/suppliers/new',
    supplier: (supplierId: string) => `/stock/suppliers/${id(supplierId)}`,
    inboundShipments: () => '/stock/inbound-shipments',
    newInboundShipment: () => '/stock/inbound-shipments/new',
    inboundShipment: (shipmentId: string) => `/stock/inbound-shipments/${id(shipmentId)}`,
  },

  customers: {
    list: () => '/customers',
    detail: (customerId: string) => `/customers/${id(customerId)}`,
    bulkEdit: () => '/customers/bulk-edit',
    segments: () => '/customers/segments',
    newSegment: () => '/customers/segments/new',
    segment: (segmentId: string) => `/customers/segments/${id(segmentId)}`,
    /** Customers › Companies: businesses that buy from the store (B2B, 30 Nov 2026). */
    companies: () => '/customers/companies',
    company: (companyId: string) => `/customers/companies/${id(companyId)}`,
    newContract: (companyId: string) => `/customers/companies/${id(companyId)}/contracts/new`,
    contract: (companyId: string, contractId: string) =>
      `/customers/companies/${id(companyId)}/contracts/${id(contractId)}`,
  },

  content: {
    home: () => '/content',
    files: () => '/content/files',
    /** One file's page; `query` and `type` keep the library's filter for its previous / next. */
    file: (fileId: string, filter?: { query?: string | null; type?: string | null }) => {
      const params = new URLSearchParams()
      if (filter?.query) params.set('query', filter.query)
      if (filter?.type) params.set('type', filter.type)
      const qs = params.toString()
      return `/content/files/${id(fileId)}${qs ? `?${qs}` : ''}`
    },
    storage: () => '/content/files/storage',
    menus: () => '/content/menus',
    menu: (menuId: string) => `/content/menus/${id(menuId)}`,
    redirects: () => '/content/menus/redirects',
    contentTypes: () => '/content/metaobjects',
    newContentType: () => '/content/metaobjects/new',
    newBlankContentType: () => '/content/metaobjects/new/blank',
    contentType: (type: string) => `/content/metaobjects/${id(type)}`,
    contentTypeDefinition: (type: string) => `/content/metaobjects/${id(type)}/definition`,
    newEntry: (type: string) => `/content/metaobjects/${id(type)}/new`,
    entry: (type: string, entryId: string) => `/content/metaobjects/${id(type)}/${id(entryId)}`,
    blogPosts: () => '/content/blog-posts',
    newBlogPost: () => '/content/blog-posts/new',
    blogPost: (postId: string) => `/content/blog-posts/${id(postId)}`,
    blogs: () => '/content/blog-posts/blogs',
  },

  analytics: {
    home: () => '/analytics',
    live: () => '/analytics/live',
    reports: () => '/analytics/reports',
    report: (slug: string) => `/analytics/reports/${id(slug)}`,
    query: () => '/analytics/reports/query',
    /** An AI answer's table as a report (a snapshot, or a saved one with `?saved=`). */
    answer: () => '/analytics/reports/answer',
  },

  growth: {
    home: () => '/growth',
    attribution: () => '/growth/attribution',
    autopilot: () => '/growth/autopilot',
    campaigns: () => '/growth/campaigns',
    /** The Campaigns page's Tracking links tab (`/growth/links` redirects here). */
    trackingLinks: () => '/growth/campaigns?tab=links',
    /** `segment` starts the campaign aimed at that segment (a segment's "Email this segment"). */
    newCampaign: (opts?: { segment?: string }) =>
      opts?.segment
        ? `/growth/campaigns/new?segment=${encodeURIComponent(opts.segment)}`
        : '/growth/campaigns/new',
    campaign: (campaignId: string) => `/growth/campaigns/${id(campaignId)}`,
    automations: () => '/growth/automations',
    automation: (automationId: string) => `/growth/automations/${id(automationId)}`,
    links: () => '/growth/links',
  },

  discounts: {
    list: () => '/discounts',
    /** `segment` starts the discount for that segment's customers only. */
    new: (opts?: { segment?: string }) =>
      opts?.segment
        ? `/discounts/new?segment=${encodeURIComponent(opts.segment)}`
        : '/discounts/new',
    detail: (discountId: string) => `/discounts/${id(discountId)}`,
  },

  /** The countries the store sells to (top-level, like Shopify; was under Settings). */
  markets: {
    list: () => '/markets',
    /** Shopify's "Markets graph view": the list page in its graph mode. */
    graph: () => '/markets?view=graph',
    new: () => '/markets/new',
    /** New market for one country, named after it (a suggested market on the list). */
    newFor: (country: string, name: string) =>
      `/markets/new?${new URLSearchParams({ country, name }).toString()}`,
    detail: (marketId: string) => `/markets/${id(marketId)}`,
  },

  /** Which products each market sells and at what prices (Markets › Catalogs, as in Shopify). */
  catalogs: {
    list: () => '/markets/catalogs',
    /** `market` starts the new catalog on that market (a market page's Catalogs ⊕). */
    new: (opts?: { market?: string }) =>
      opts?.market
        ? `/markets/catalogs/new?${new URLSearchParams({ market: opts.market })}`
        : '/markets/catalogs/new',
    detail: (catalogId: string) => `/markets/catalogs/${id(catalogId)}`,
  },

  /** Store changes that go live at a set time: under Markets, as in Shopify (Markets › Rollouts). */
  rollouts: {
    list: () => '/markets/rollouts',
    new: () => '/markets/rollouts/new',
    detail: (rolloutId: string) => `/markets/rollouts/${id(rolloutId)}`,
  },

  onlineStore: {
    home: () => '/online-store',
    themes: () => '/online-store/themes',
    themeEditor: (themeId: string) => `/online-store/themes/${id(themeId)}/editor`,
    /** Edit code: the theme's files (an imported theme's Liquid, a native theme's JSON). */
    themeCode: (themeId: string) => `/online-store/themes/${id(themeId)}/code`,
    themeImportNew: () => '/online-store/themes/import',
    themeImport: (themeId: string) => `/online-store/themes/${id(themeId)}/import`,
    /** What an uploaded theme still needs from this store. */
    themeUploaded: (themeId: string) => `/online-store/themes/${id(themeId)}/uploaded`,
    pages: () => '/online-store/pages',
    page: (pageId: string) => `/online-store/pages/${id(pageId)}`,
    pageContent: (pageId: string) => `/online-store/pages/${id(pageId)}/content`,
    blog: () => '/online-store/blog',
    preferences: () => '/online-store/preferences',
    seo: () => '/online-store/seo',
    seoAssistant: () => '/online-store/seo/assistant',
  },

  salesChannels: {
    agentic: () => '/sales-channels/agentic',
    agenticReadiness: () => '/sales-channels/agentic/readiness',
    agenticControls: () => '/sales-channels/agentic/controls',
    agenticKnowledge: () => '/sales-channels/agentic/knowledge',
    social: () => '/sales-channels/social',
    /** The Inbox app's channel: conversations, quick replies and settings. */
    inbox: () => '/sales-channels/inbox',
    inboxConversations: () => '/sales-channels/inbox/conversations',
    /** One conversation open in the inbox (and the tab it sits in). */
    inboxConversation: (conversationId: string, view?: string) =>
      `/sales-channels/inbox/conversations?id=${id(conversationId)}${view ? `&view=${id(view)}` : ''}`,
    inboxQuickReplies: () => '/sales-channels/inbox/quick-replies',
    /** The answers the Inbox AI agent quotes. */
    inboxKnowledge: () => '/sales-channels/inbox/knowledge',
    /** Shopify Inbox's Agent page: training, persona and capabilities. */
    inboxAgent: () => '/sales-channels/inbox/agent',
    /** Agent › Practice scenarios, on one category (support, store_policies, sales). */
    inboxPractice: (category?: string) =>
      category
        ? `/sales-channels/inbox/agent/practice?category=${id(category)}`
        : '/sales-channels/inbox/agent/practice',
    /** Inbox settings: the overview, or one section of it (hours, contact, privacy). */
    inboxSettings: (section?: string) =>
      section
        ? `/sales-channels/inbox/settings?section=${id(section)}`
        : '/sales-channels/inbox/settings',
    /** Facebook, Instagram and WhatsApp share one Meta page, a tab each. */
    socialMeta: () => '/sales-channels/social/meta',
    /** The Meta page's "Ads results" tab: ad spend matched with real orders. */
    metaAds: () => '/sales-channels/social/meta/ads',
    metaAdsCampaigns: () => '/sales-channels/social/meta/ads/campaigns',
    metaAdsCampaign: (campaignId: string) =>
      `/sales-channels/social/meta/ads/campaigns/${id(campaignId)}`,
    socialChannel: (channel: string) =>
      META_SURFACES.includes(channel)
        ? `/sales-channels/social/meta?surface=${id(channel)}`
        : `/sales-channels/social/${id(channel)}`,
  },

  apps: {
    list: () => '/apps',
    /** The Apps list with one app's details open (the app frame's "Manage app"). */
    details: (pluginId: string) => `/apps?details=${encodeURIComponent(pluginId)}`,
    /** Browsing apps to add, inside the admin (Shopify's App Store home). */
    store: (category?: string) =>
      category ? `/apps/store?category=${encodeURIComponent(category)}` : '/apps/store',
    /**
     * The install flow for one app: where the App Store website's Install button lands
     * (`appStoreUrl` in `@commerce/config/site` is the store itself, outside the admin).
     */
    install: (pluginId: string, storeId?: string) =>
      `/apps/install?app=${encodeURIComponent(pluginId)}${storeId ? `&store=${encodeURIComponent(storeId)}` : ''}`,
    /** An installed app's own screen: `/apps/<pluginId>/<...path>`. */
    page: (pluginId: string, ...path: string[]) =>
      ['/apps', id(pluginId), ...path.map(id)].join('/'),
    connect: (providerId: string) => `/apps/${id(providerId)}/connect`,
    settings: (appId: string) => `/apps/${id(appId)}/settings`,
  },

  settings: {
    home: () => '/settings',
    store: () => '/settings/store',
    payments: () => '/settings/payments',
    paymentsAdvanced: () => '/settings/payments/advanced',
    paymentProviders: () => '/settings/payments/providers',
    paymentProvider: (providerId: string) => `/settings/payments/providers/${id(providerId)}`,
    checkout: () => '/settings/checkout',
    checkoutEditor: () => '/settings/checkout/editor',
    /** `open` opens one section in place (`dispatch` holds the ship-from address). */
    shipping: (open?: 'rates' | 'dispatch' | 'split' | 'courier' | 'pincode') =>
      open ? `/settings/shipping?open=${open}` : '/settings/shipping',
    packages: () => '/settings/shipping/packages',
    /** When orders go out, with More options open at the ship-from (pickup) address fields. */
    shippingAddress: () => '/settings/shipping?open=dispatch&focus=address',
    newShippingZone: (profileId?: string) =>
      profileId
        ? `/settings/shipping/zones/new?profile=${id(profileId)}`
        : '/settings/shipping/zones/new',
    /** A new zone in the General profile, its name and countries filled in (a market's). */
    newShippingZoneFor: (name: string, countries: readonly string[]) =>
      `/settings/shipping/zones/new?${new URLSearchParams({ name, countries: countries.join(',') })}`,
    newShippingProfile: () => '/settings/shipping/profiles/new',
    shippingProfile: (profileId: string) => `/settings/shipping/profiles/${id(profileId)}`,
    shippingZone: (zoneId: string) => `/settings/shipping/zones/${id(zoneId)}`,
    taxes: () => '/settings/taxes',
    costs: () => '/settings/costs',
    expenses: () => '/settings/expenses',
    locations: () => '/settings/locations',
    location: (locationId: string) => `/settings/locations/${id(locationId)}`,
    domains: () => '/settings/domains',
    domain: (domainId: string) => `/settings/domains/${id(domainId)}`,
    notifications: () => '/settings/notifications',
    /** One customer message: its preview, test and on/off (Shopify's email page). */
    notification: (messageId: string) => `/settings/notifications/${id(messageId)}`,
    /** The full-page block editor of one message's email. */
    notificationEdit: (messageId: string) => `/settings/notifications/${id(messageId)}/edit`,
    /** Logo, logo size, accent colour and buttons for every email at once. */
    emailBranding: () => '/settings/notifications/branding',
    policies: () => '/settings/policies',
    /** Setups that break or hurt checkout and orders, each with a link to fix it. */
    storeHealth: () => '/settings/store-health',
    policy: (type: string) => `/settings/policies/${id(type)}`,
    privacy: () => '/settings/privacy',
    privacyBanner: () => '/settings/privacy?open=banner',
    privacyRequests: () => '/settings/privacy/requests',
    privacyRequest: (requestId: string) => `/settings/privacy/requests/${id(requestId)}`,
    customerAccounts: () => '/settings/customer-accounts',
    customData: () => '/settings/custom-data',
    /** One kind of record's extra fields (`products`, `blog-posts`, `store`…). */
    customDataOwner: (slug: string) => `/settings/custom-data/${id(slug)}`,
    returns: () => '/settings/returns',
    /** Settings › Printed documents: the packing slip, pick list and invoice templates. */
    templates: () => '/settings/templates',
    template: (kind: string) => `/settings/templates/${id(kind)}`,
    staff: () => '/settings/staff',
    /** Settings → Staff → Roles: every role, Shopify's roles list. */
    staffRoles: () => '/settings/staff/roles',
    newRole: () => '/settings/staff/roles/new',
    role: (roleId: string) => `/settings/staff/roles/${id(roleId)}`,
    ai: () => '/settings/ai',
    /** Changes waiting for a different member's approval, and your own requests. */
    approvals: () => '/settings/approvals',
    /** Who changed what in the store (Settings → Activity log). */
    activityLog: () => '/settings/activity',
    /** Settings → Plan: your plan, this month's usage and the apps you pay for. */
    plan: () => '/settings/plan',
    /** Settings → Plan → Change plan: every plan side by side. */
    billingPlans: () => '/settings/plan/change',
    /** Settings → Billing: the current billing cycle and past bills (Shopify's Billing). */
    billing: () => '/settings/billing',
    /** Settings → Billing → the current billing cycle's breakdown. */
    billingUpcoming: () => '/settings/billing/upcoming',
    /** Settings → Billing → Billing profile: how you pay, where invoices go, the currency. */
    billingProfile: () => '/settings/billing/profile',
    /** Settings → MCP & API; `activity` is its full activity log. */
    mcp: (page?: 'activity') => (page ? `/settings/mcp/${page}` : '/settings/mcp'),
  },

  /** The Koomerce staff console (`src/app/(platform)`), outside any store. */
  platform: {
    overview: () => '/platform',
    stores: () => '/platform/stores',
    store: (storeId: string) => `/platform/stores/${id(storeId)}`,
    users: () => '/platform/users',
    audit: () => '/platform/audit',
    rustHandbacks: () => '/platform/rust-handbacks',
  },

  dev: {
    editor: () => '/dev/editor',
    emails: () => '/dev/emails',
    email: (template: string) => `/dev/emails/${id(template)}`,
  },
} as const
