import { protectedProcedure } from '../procedures'
import { accountRouter } from './account'
import { activityRouter } from './activity'
import { activityLogRouter } from './activity-log'
import { affiliatesRouter } from './affiliates'
import { aftercareRouter } from './aftercare'
import { aiRouter } from './ai'
import { analyticsRouter } from './analytics'
import { apiAccessRouter } from './api-access'
import { appearanceRouter } from './appearance'
import { approvalsRouter } from './approvals'
import { appsRouter } from './apps'
import { automationsRouter } from './automations'
import { backInStockRouter } from './back-in-stock'
import { billingRouter } from './billing'
import { blogRouter } from './blog'
import { bugReportsRouter } from './bug-reports'
import { businessGstRouter } from './business-gst'
import { cartUpsellRouter } from './cart-upsell'
import { catalogsRouter } from './catalogs'
import { chatwootRouter } from './chatwoot'
import { checkoutSettingsRouter } from './checkout-settings'
import { claimMessagesRouter } from './claim-messages'
import { codRtoRouter } from './cod-rto'
import { collectionsRouter } from './collections'
import { companiesRouter } from './companies'
import { companyContractsRouter } from './company-contracts'
import { customerAccountsRouter } from './customer-accounts'
import { customerPrivacyRouter } from './customer-privacy'
import { customersRouter } from './customers'
import { dashboardRouter } from './dashboard'
import { deliveryOptionsRouter } from './delivery-options'
import { devEmailsRouter } from './dev-emails'
import { discountsRouter } from './discounts'
import { documentsRouter } from './documents'
import { domainsRouter } from './domains'
import { emiRouter } from './emi'
import { formsRouter } from './forms'
import { giftCardsRouter } from './gift-cards'
import { growthbookRouter } from './growthbook'
import { gstInvoicesRouter } from './gst-invoices'
import { gstInvoicesProductsRouter } from './gst-invoices-products'
import { honoPreviewRouter } from './hono-preview'
import { inboxRouter } from './inbox'
import { inventoryRouter, purchaseOrdersRouter, transfersRouter } from './inventory'
import { invitationsRouter } from './invitations'
import { loyaltyRouter } from './loyalty'
import { marketingRouter } from './marketing'
import { marketsRouter } from './markets'
import { mediaRouter } from './media'
import { meilisearchRouter } from './meilisearch'
import { metaAdsRouter } from './meta-ads'
import { metaobjectsRouter } from './metaobjects'
import { mobileAuthRouter } from './mobile-auth'
import { monthlyExpensesRouter } from './monthly-expenses'
import { navigationRouter } from './navigation'
import { notificationsRouter } from './notifications'
import { oauthConsentRouter } from './oauth-consent'
import { onboardingRouter } from './onboarding'
import { ordersRouter } from './orders'
import { pagesRouter } from './pages'
import { paymentsRouter } from './payments'
import { pixelsRouter } from './pixels'
import { platformRouter } from './platform'
import { platformAppsRouter } from './platform-apps'
import { policiesRouter } from './policies'
import { preordersRouter } from './preorders'
import { productsRouter } from './products'
import { profitCostsRouter } from './profit-costs'
import { purchaseDocumentsRouter } from './purchase-documents'
import { inboundShipmentsRouter, purchaseChargesRouter, suppliersRouter } from './purchasing'
import { quantityBreaksRouter } from './quantity-breaks'
import { reauthRouter } from './reauth'
import { redirectsRouter } from './redirects'
import { returnsRouter } from './returns'
import { reviewsRouter } from './reviews'
import { rolloutsRouter } from './rollouts'
import { salesChannelsRouter } from './sales-channels'
import { searchRouter } from './search'
import { searchConsoleRouter } from './search-console'
import { seoRouter } from './seo'
import { serialsRouter } from './serials'
import { shipmentsRouter } from './shipments'
import { shippingRouter } from './shipping'
import { shopifyImportRouter } from './shopify-import'
import { shortLinksRouter } from './short-links'
import { signInPageRouter } from './sign-in-page'
import { socialRouter } from './social'
import { staffRouter } from './staff'
import { storeRouter } from './store'
import { storeCreditRouter } from './store-credit'
import { storeDataRouter } from './store-data'
import { taxesRouter } from './taxes'
import { themesRouter } from './themes'
import { umamiRouter } from './umami'
import { yearRecapRouter } from './year-recap'

export const appRouter = {
  activity: activityRouter,
  activityLog: activityLogRouter,
  me: protectedProcedure.handler(({ context }) => context.session),
  account: accountRouter,
  reauth: reauthRouter,
  mobileAuth: mobileAuthRouter,
  store: storeRouter,
  storeData: storeDataRouter,
  appearance: appearanceRouter,
  honoPreview: honoPreviewRouter,
  themes: themesRouter,
  products: productsRouter,
  collections: collectionsRouter,
  inventory: inventoryRouter,
  purchaseOrders: purchaseOrdersRouter,
  transfers: transfersRouter,
  suppliers: suppliersRouter,
  inboundShipments: inboundShipmentsRouter,
  purchaseCharges: purchaseChargesRouter,
  purchaseDocuments: purchaseDocumentsRouter,
  pages: pagesRouter,
  apiAccess: apiAccessRouter,
  billing: billingRouter,
  blog: blogRouter,
  metaobjects: metaobjectsRouter,
  navigation: navigationRouter,
  redirects: redirectsRouter,
  salesChannels: salesChannelsRouter,
  seo: seoRouter,
  orders: ordersRouter,
  returns: returnsRouter,
  aftercare: aftercareRouter,
  claimMessages: claimMessagesRouter,
  serials: serialsRouter,
  shipments: shipmentsRouter,
  shipping: shippingRouter,
  payments: paymentsRouter,
  checkoutSettings: checkoutSettingsRouter,
  policies: policiesRouter,
  customerPrivacy: customerPrivacyRouter,
  customerAccounts: customerAccountsRouter,
  notifications: notificationsRouter,
  customers: customersRouter,
  companies: companiesRouter,
  companyContracts: companyContractsRouter,
  inbox: inboxRouter,
  discounts: discountsRouter,
  marketing: marketingRouter,
  automations: automationsRouter,
  shortLinks: shortLinksRouter,
  giftCards: giftCardsRouter,
  storeCredit: storeCreditRouter,
  preorders: preordersRouter,
  apps: appsRouter,
  gstInvoices: gstInvoicesRouter,
  gstInvoicesProducts: gstInvoicesProductsRouter,
  taxes: taxesRouter,
  businessGst: businessGstRouter,
  profitCosts: profitCostsRouter,
  monthlyExpenses: monthlyExpensesRouter,
  shopifyImport: shopifyImportRouter,
  affiliates: affiliatesRouter,
  social: socialRouter,
  pixels: pixelsRouter,
  codRto: codRtoRouter,
  loyalty: loyaltyRouter,
  cartUpsell: cartUpsellRouter,
  quantityBreaks: quantityBreaksRouter,
  yearRecap: yearRecapRouter,
  deliveryOptions: deliveryOptionsRouter,
  platformApps: platformAppsRouter,
  backInStock: backInStockRouter,
  emi: emiRouter,
  forms: formsRouter,
  reviews: reviewsRouter,
  umami: umamiRouter,
  chatwoot: chatwootRouter,
  growthbook: growthbookRouter,
  search: searchRouter,
  searchConsole: searchConsoleRouter,
  meilisearch: meilisearchRouter,
  dashboard: dashboardRouter,
  analytics: analyticsRouter,
  ai: aiRouter,
  approvals: approvalsRouter,
  media: mediaRouter,
  staff: staffRouter,
  documents: documentsRouter,
  domains: domainsRouter,
  markets: marketsRouter,
  metaAds: metaAdsRouter,
  catalogs: catalogsRouter,
  rollouts: rolloutsRouter,
  invitations: invitationsRouter,
  onboarding: onboardingRouter,
  bugReports: bugReportsRouter,
  platform: platformRouter,
  signInPage: signInPageRouter,
  oauthConsent: oauthConsentRouter,
  devEmails: devEmailsRouter,
}

export type AppRouter = typeof appRouter
