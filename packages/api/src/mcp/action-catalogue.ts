/**
 * Every admin procedure an MCP client may reach through `searchActions` / `describeAction` /
 * `runAction`, and how each one is treated:
 *
 *   read       runs at once
 *   write      runs at once with the member's role (a role's "Needs approval" tick queues it)
 *   sensitive  always waits for a person in the admin (AI approvals) and runs as the member
 *              who approves it, even for the owner: store text an AI reads can carry orders
 *   excluded   never listed, never run (sign-in and sessions, tokens, platform and cross-store)
 *
 * The explicit tables below win; otherwise a name that starts with a read verb is a read, a
 * name that starts with delete/remove/cancel/refund… is sensitive, and the rest are writes.
 * Each router namespace maps to the grant area (`@commerce/core/api-access`) a client must
 * hold: read for reads, write for anything else. The catalogue itself is walked from the live
 * router (`buildCatalogue`), so a new procedure appears without editing this file.
 */
import type { ApiArea } from '@commerce/core/api-access'
import { type AnyProcedure, isProcedure } from '@orpc/server'
import { NAMESPACE_AREA, PATH_AREA } from './action-areas'
import { ACTION_DOCS } from './action-docs.generated'

export type ActionKind = 'read' | 'write' | 'sensitive'

const READ_PREFIXES = [
  'list',
  'get',
  'find',
  'search',
  'count',
  'summary',
  'stats',
  'preview',
  'quote',
  'check',
  'status',
  // Calculations: work out a number from what is sent, save nothing (draft GST, delivery dates).
  'estimate',
]

/** Names that only read but do not start with a read verb. */
const READ_NAMES = new Set([
  'abandonedStats',
  'action',
  'activity',
  'activityCsv',
  'adjustments',
  'analytics',
  'apps',
  'assignments',
  'audience',
  'audit',
  'autopay',
  'backgroundWork',
  'bigSaleDays',
  'blogs',
  'bulkJob',
  'bulkJobs',
  'charts',
  'connection',
  'consent',
  'controls',
  'costs',
  'counts',
  'couriers',
  'current',
  'customer',
  'defaults',
  'definition',
  'definitions',
  'download',
  'downloadExport',
  'draftTiles',
  'entries',
  'entry',
  'estimateDelivery',
  'experiments',
  'export',
  'exportCsv',
  'exportRows',
  'facets',
  'feed',
  'files',
  'forCustomer',
  'forOrder',
  'forProduct',
  'grants',
  'gstNumbers',
  'gstr1',
  'gstr1Csv',
  'gstr1Json',
  'gstr3b',
  'health',
  'history',
  'ids',
  'indiaPostLabel',
  'issueGroups',
  'issues',
  'label',
  'live',
  'locations',
  'loopSources',
  'loopValues',
  'lookupPincode',
  'me',
  'members',
  'metafieldDefinitions',
  'metafields',
  'neighbours',
  'order',
  'orderActions',
  'orderStates',
  'origin',
  'overview',
  'pdf',
  'pick',
  'policy',
  'product',
  'profit',
  'properties',
  'query',
  'readiness',
  'readyToShip',
  'recent',
  'references',
  'report',
  'reports',
  'requests',
  'resolveOrderNumbers',
  'review',
  'roles',
  'rtoSummary',
  'salesRegister',
  'savedReports',
  'segment',
  'segments',
  'sendableChannels',
  'seriesNext',
  'settings',
  'settingsPreview',
  'setupChecklist',
  'sheet',
  'sitemaps',
  'snapshot',
  'sourceValues',
  'sources',
  'storageMigrationStatus',
  'tabCounts',
  'tags',
  'template',
  'tiles',
  'toShipCount',
  'totals',
  'usage',
  'version',
  'versions',
  'view',
  'wallets',
  'whatsappStats',
  'whatsappTemplates',
])

/** Reads whose name says otherwise. */
const READ_PATHS = new Set([
  // Reads found logged as changes by the 26 Dec confirm sweep.
  'honoPreview.token',
  'account.sidebarPins',
  'account.pushDevices',
  // Reads that wrote an activity row on every view, found while porting them to Rust
  // (#1927, #1930, #1932, #1937, #1940, #1941, #1946). store.serverConfig runs on every
  // admin page load; reviews.widgets on every theme editor render.
  'orders.whatsappChat',
  'customers.whatsappChat',
  'customerPrivacy.emailSuppression',
  'preorders.campaigns.variants',
  'store.serverConfig',
  'deliveryOptions.collectionTwins',
  'shipping.profiles.productEntries',
  'shipping.profiles.collectionProducts',
  'cartUpsell.state',
  'cartUpsell.stickyCart',
  'cartUpsell.themeLook',
  'cartUpsell.drawerColours',
  'cartUpsell.carts',
  'cartUpsell.discounts',
  'cartUpsell.discount',
  'cartUpsell.analyticsTopProducts',
  'cartUpsell.analyticsCsv',
  'reviews.qrLinks',
  'reviews.widgets',
  'reviews.pastOrdersPreview',
  'quantityBreaks.testResults',
  'catalogs.productPrices',
  'products.bulkEditSheet',
  'navigation.themePlacements',
  'affiliates.payouts.tdsReport',
  'notifications.branding',
  'notifications.emailSuppressions',
  'purchaseOrders.soldLines',
  'inboundShipments.outstanding',
  'redirects.brokenLinks',
  'seo.agentReadiness',
  'marketing.emailTemplates.starters',
  'documents.templates',
  'media.videoLink',
  'media.folders',
  'media.posterFor',
  // The admin layout's reads on every page, and the product page's sales card: neither changes
  // anything, so neither may write an activity log row on each page view.
  'store.shell',
  'products.sales',
  // The Orders list's items popover (#1908): reads an order's lines, never an activity row.
  'orders.linePeek',
  // Home's to-do settings and smart cards (#1909): read on every Home load, never a change.
  'dashboard.todos',
  'dashboard.cards',
  // The Analytics checkout funnel (#1912) and the product page's re-charged parcels warning
  // (#1914): read on every view, so neither may log an activity row or wait in Approvals.
  'analytics.checkoutDropOff',
  'shipments.productRecharges',
  // A variant's custom fields panel (#1918): read on every open, never a change.
  'metaobjects.variantMetafields',
  // Pages that read on every view and were logged as changes (#1921, #1922).
  'customerPrivacy.request',
  'themes.lastSaved',
  'orders.sessions',
  'orders.sameBoxChoices',
  'orders.replacementCandidates',
  'orders.checkoutDropOff',
  'shipments.courierOverview',
  'shipments.courierPickupPlaces',
  'shipments.weightDisputes',
  'orders.draftMarket',
  'analytics.checkoutDropOff',
  'analytics.targets.suggestions',
  'payments.setup',
  'rollouts.holds',
  'rollouts.results',
  'payments.testMode',
  // Markets › Catalogs: Export reads the prices; Import's match reads a file and saves nothing.
  'catalogs.exportPrices',
  'serials.exportRows',
  'catalogs.matchPriceCsv',
  // "Test connection" buttons: try the typed or saved keys against the service, save nothing.
  'payments.testConnection',
  'store.testDecentroConnection',
  'store.testDelhiveryConnection',
  'store.testStorageConnection',
  'chatwoot.settings.test',
  'growthbook.settings.test',
  'umami.settings.test',
  'meilisearch.test',
  'shopifyImport.testConnection',
  'gstInvoices.bulkDownload',
  // What a new contract can use, and what a signed one gives a new draft order: saves nothing.
  'companyContracts.options',
  'companyContracts.draftTerms',
  // What the "Make delivery challan" dialog starts with, saves nothing.
  'gstInvoices.challans.plan',
  // Joins the batch's labels into one PDF to print, saves nothing.
  'shipments.labelSheet',
  'inbox.sync',
  'inbox.panel',
  'inbox.assignees',
  'inbox.metrics',
  'inbox.shareableDiscounts',
  'inbox.cards',
  'inbox.training.progress',
  'apps.testConnection',
  'collections.products',
  'giftCards.products',
  'preorders.overview',
  'reviews.products',
  'marketing.emailBrand',
  'marketing.setup',
  'automations.catalogue',
  'automations.templates',
  'automations.testRun',
  'notifications.design',
  'notifications.senderEmail',
  'salesChannels.social',
  'shopifyImport.preflight',
  'shopifyImport.run',
  'shopifyImport.runs',
  'staff.invitations',
  'themes.code.read',
  'themes.download',
  'themes.import.head',
  'themes.import.render',
  'themes.logo',
  'themes.packs',
  // Signs a link, saves nothing.
  'themes.shareToken',
])

/** Whole namespaces no client may see: people's own sign-in, store picking, the platform. */
const EXCLUDED_NAMESPACES: Record<string, string> = {
  account: "the member's own sign-in, sessions and account deletion",
  me: "the member's own session",
  reauth: "the member's own step-up re-verification (people only)",
  mobileAuth: "the mobile app's own sign-in, tokens and store switch (people only)",
  onboarding: 'creating a new store (cross-store)',
  invitations: 'accepting an invitation to another store (cross-store)',
  bugReports: 'files issues with the platform team (internal)',
  platform: 'the platform staff console (cross-store, staff only)',
  approvals: "deciding other members' changes (people only)",
}

/** Single procedures no client may see. */
const EXCLUDED_PATHS: Record<string, string> = {
  'affiliates.payouts.exportCsv': 'decrypted bank accounts and UPI IDs (people only)',
  'pixels.setToken': 'saves a Meta Conversions API token (owner rule: tokens never over MCP)',
  'pixels.clearToken': 'removes a Meta Conversions API token (owner rule: tokens never over MCP)',
  'affiliates.payouts.tdsReport': 'decrypted PANs for the 26Q return (people only)',
  'apiAccess.createToken': 'creates an access token',
  'apiAccess.revoke': 'revokes MCP clients and access tokens',
  'ai.approveAction': 'a client must never approve its own proposals',
  'ai.reviseAction': 'edits a waiting proposal (people only)',
  'ai.cancelAction': 'cancels a waiting proposal (people only)',
  'automations.approvals.decide': 'approves an automation step (people only)',
  'ai.undoAction': 'undoes an approved AI change (people only)',
  'ai.assistant': 'the admin AI bar itself (a streamed model answer)',
  'payments.razorpayOAuthStart': 'a browser sign-in hand-off to Razorpay',
  'payments.razorpayOAuthComplete': 'a browser sign-in hand-off to Razorpay',
  'searchConsole.connectStart': 'a browser sign-in hand-off to Google',
  'searchConsole.connectComplete': 'a browser sign-in hand-off to Google',
  'platformApps.completeWhatsapp': 'a browser sign-in hand-off to Meta (WhatsApp Embedded Signup)',
  'inbox.streamAccess': 'opens a browser realtime stream (people only)',
  'inbox.typing': 'a typing indicator from a person at the keyboard',
  'honoPreview.token': 'a browser preview hand-off for the owner (people only)',
  'media.presign': 'a browser upload hand-off',
  'media.confirm': 'a browser upload hand-off',
  'customers.signInAs': 'a browser sign-in hand-off to the storefront as a shopper (people only)',
}

/** Namespaces where every change is sensitive: money, keys, people, the store itself. */
const SENSITIVE_NAMESPACES: Record<string, string> = {
  payments: 'payment gateway keys and settings',
  staff: 'staff, roles and permissions',
  billing: 'billing and plan',
  domains: 'domains',
  storeData: 'store export, deletion and transfer',
  apiAccess: 'MCP & API settings',
}

/** Name prefixes that delete, cancel or move money. */
const SENSITIVE_PREFIXES = [
  'delete',
  'remove',
  'uninstall',
  'anonymise',
  'cancel',
  'refund',
  'disconnect',
  'revoke',
]

const SENSITIVE_PATHS: Record<string, string> = {
  'affiliates.payouts.markPaid': 'records an affiliate payout as paid (money)',
  'affiliates.payouts.create': 'groups commissions into payouts (money)',
  'affiliates.commissions.decide': 'approves or rejects an affiliate commission (money)',
  'affiliates.commissions.approveDue': 'approves every due affiliate commission (money)',
  'affiliates.blocklist.add': 'blocks buyers or affiliates (fraud list)',
  'affiliates.blocklist.remove': 'unblocks buyers or affiliates (fraud list)',
  'inbox.send': 'sends a message to a shopper',
  'companyContracts.send': 'emails a contact a private link to sign a contract',
  'companyContracts.updateSettings': 'off stops contract links already sent',
  'cartUpsell.publish': 'puts the cart drawer live and turns on its reward discounts (money)',
  'cartUpsell.activateCart': 'puts a cart drawer live and turns on its reward discounts (money)',
  'cartUpsell.createTest': 'starts a cart drawer A/B test that shoppers see at once',
  'cartUpsell.saveDiscount': 'creates or changes a cart drawer discount (money)',
  'cartUpsell.setDiscountLive': 'turns a cart drawer discount on or off (money)',
  'quantityBreaks.save': 'creates or changes a quantity deal, which changes prices (money)',
  'quantityBreaks.setLive': 'turns a quantity deal on or off (money)',
  'yearRecap.send': 'sends every chosen customer their year recap with a discount code (money)',
  'yearRecap.sendTest': 'emails a test year recap to the signed-in staff member',
  'returns.storeCredit': "adds a return's value to the customer's store credit balance (money)",
  'giftCards.issue': 'issues a gift card (money)',
  'giftCards.adjust': 'changes a gift card balance (money)',
  'storeCredit.adjust': "changes a customer's store credit balance (money)",
  'storeCredit.moveGiftCards': 'moves gift card balances into store credit balances (money)',
  'loyalty.adjust': "changes a customer's loyalty points, which are store credit (money)",
  'loyalty.redemptions.redeemFor':
    "spends a customer's loyalty points on a reward and issues its code or store credit (money)",
  'loyalty.redemptions.cancel': 'cancels a reward code and gives the loyalty points back (money)',
  'loyalty.members.import': "sets or adds customers' loyalty points from a file (money)",
  'loyalty.members.resetAll': "takes every customer's loyalty points to 0 (money)",
  'giftCards.setDisabled': 'disables a gift card (money)',
  'customers.merge':
    'merges two customer records into one (moves orders, store credit and sign-ins; closes the other record)',
  'orders.collectPayment': 'records money collected',
  'store.updatePayments': 'payment settings',
  'store.updateStorage': 'storage keys',
  'store.migrateStorage': 'moves every file to new storage',
  'marketing.campaigns.schedule': 'sends a campaign to customers',
  'automations.publish': 'a standing order to change the store',
  'automations.setStatus': 'switches a workflow on or off',
  'automations.runNow': 'runs a workflow on records now',
  'automations.runs.retry': 'runs a workflow step again',
  'rollouts.end':
    'ends a running sale: rolls the theme, checkout and discounts back, or keeps them (an A/B test: ships the Treatment or keeps the Control)',
}

/** Writes that turn sensitive for some inputs. */
const SENSITIVE_WHEN: Record<string, { note: string; when: (input: unknown) => boolean }> = {
  'orders.setStatus': {
    note: 'cancelling an order',
    when: (input) => field(input, 'status') === 'cancelled',
  },
  'products.bulk': {
    note: 'deleting products',
    when: (input) => field(field(input, 'action'), 'kind') === 'delete',
  },
}

function field(value: unknown, key: string): unknown {
  return value && typeof value === 'object' ? (value as Record<string, unknown>)[key] : undefined
}

/** `getGeneral` starts with `get`; `getaway` does not. */
const startsWithWord = (name: string, word: string) =>
  name === word || (name.startsWith(word) && /[A-Z]/.test(name.charAt(word.length)))

const namespaceOf = (path: string) => path.split('.')[0] ?? ''
const nameOf = (path: string) => path.split('.').at(-1) ?? ''

/** Why a path is never offered, or null when it is. */
export function exclusionReason(path: string): string | null {
  const ns = namespaceOf(path)
  return (
    EXCLUDED_NAMESPACES[ns] ??
    EXCLUDED_PATHS[path] ??
    (areaOf(path) ? null : 'no MCP & API area covers it yet')
  )
}

/** The grant area a path belongs to, or null when none does. */
export function areaOf(path: string): ApiArea | null {
  return PATH_AREA[path] ?? NAMESPACE_AREA[namespaceOf(path)] ?? null
}

/** How a procedure is treated, before looking at its input. Excluded paths are `null`. */
export function classifyAction(path: string): ActionKind | null {
  if (exclusionReason(path)) return null
  return kindByName(path)
}

/** `classifyAction` without the exclusions: the explicit tables, then the name. */
function kindByName(path: string): ActionKind {
  if (READ_PATHS.has(path)) return 'read'
  if (SENSITIVE_PATHS[path]) return 'sensitive'
  const name = nameOf(path)
  if (READ_NAMES.has(name) || READ_PREFIXES.some((w) => startsWithWord(name, w))) return 'read'
  if (SENSITIVE_NAMESPACES[namespaceOf(path)]) return 'sensitive'
  if (SENSITIVE_PREFIXES.some((w) => startsWithWord(name, w))) return 'sensitive'
  return 'write'
}

/**
 * How a role's "Needs approval" tick treats a call from any surface (admin, assistant, MCP,
 * API): by the same rules as `classifyAction`, but admin-only paths no MCP area covers yet
 * (staff, for one) are classified too, so they can wait in Approvals. Null for the people-only
 * exclusions (sign-in, tokens, browser hand-offs, deciding approvals), which cannot wait.
 */
export function approvalKind(path: string): ActionKind | null {
  if (EXCLUDED_NAMESPACES[namespaceOf(path)] || EXCLUDED_PATHS[path]) return null
  return kindByName(path)
}

/** True when a procedure only reads, excluded ones too: a tick never holds back a read. */
export function isReadPath(path: string): boolean {
  return kindByName(path) === 'read'
}

/** The kind for this exact call: some writes turn sensitive for some inputs. */
export function kindForInput(path: string, input: unknown): ActionKind | null {
  const kind = classifyAction(path)
  if (kind === 'write' && SENSITIVE_WHEN[path]?.when(input)) return 'sensitive'
  return kind
}

/** Why a path is sensitive, in a few words, for describe and the approval card. */
export function sensitiveNote(path: string): string | null {
  return (
    SENSITIVE_PATHS[path] ??
    SENSITIVE_NAMESPACES[namespaceOf(path)] ??
    (SENSITIVE_WHEN[path] ? `sensitive when ${SENSITIVE_WHEN[path].note}` : null) ??
    (classifyAction(path) === 'sensitive' ? 'deletes, cancels or moves money' : null)
  )
}

const words = (camel: string) =>
  camel
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z])([A-Z][a-z])/g, '$1 $2')
    .toLowerCase()

/** `purchaseOrders.markOrdered` → "Purchase orders: mark ordered". */
export function humanName(path: string): string {
  const parts = path.split('.')
  const action = words(parts.at(-1) ?? '')
  const where = words(parts.slice(0, -1).join(' '))
  const sentence = where ? `${where}: ${action}` : action
  return sentence.charAt(0).toUpperCase() + sentence.slice(1)
}

export function describePath(path: string): string {
  return ACTION_DOCS[path] ?? `${humanName(path)}.`
}

/**
 * `/api/v1` (access tokens, which act at once and have no approval step): refuse what an MCP
 * client could only ask for through approval in the settings area, and anything excluded.
 */
export function apiTokenRefusal(path: string): string | null {
  if (exclusionReason(path)) return 'Access tokens cannot use this'
  if (classifyAction(path) === 'sensitive' && areaOf(path) === 'settings')
    return 'This needs a person: do it in the admin, or ask through MCP so it waits for approval'
  return null
}

/** Every procedure in a router, with its dotted path. */
export function routerProcedures(
  node: unknown,
  path: string[] = [],
  out: { path: string; procedure: AnyProcedure }[] = [],
) {
  if (isProcedure(node)) out.push({ path: path.join('.'), procedure: node })
  else if (node && typeof node === 'object')
    for (const [key, child] of Object.entries(node)) routerProcedures(child, [...path, key], out)
  return out
}

/** The procedure at a dotted path, or null. Own keys only, so `__proto__` finds nothing. */
export function procedureAt(router: unknown, path: string): AnyProcedure | null {
  let node: unknown = router
  for (const key of path.split('.')) {
    if (!node || typeof node !== 'object' || !Object.hasOwn(node, key)) return null
    node = (node as Record<string, unknown>)[key]
  }
  return isProcedure(node) ? node : null
}
