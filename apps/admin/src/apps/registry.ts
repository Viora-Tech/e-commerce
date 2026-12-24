import type { ComponentType } from 'react'
import AffiliateDetail from '@/components/apps/affiliates/affiliate-detail'
import AffiliatesList from '@/components/apps/affiliates/affiliates-list'
import CommissionsList from '@/components/apps/affiliates/commissions-list'
import AffiliateCreatives from '@/components/apps/affiliates/creatives-page'
import AffiliatesOverview from '@/components/apps/affiliates/overview-page'
import AffiliatePayouts from '@/components/apps/affiliates/payouts-page'
import AffiliateProgramEditor from '@/components/apps/affiliates/program-editor'
import AffiliatePrograms from '@/components/apps/affiliates/programs-page'
import AffiliateSettings from '@/components/apps/affiliates/settings-page'
import AutomationApprovalsPage from '@/components/apps/automations/approvals-page'
import AutomationRunPage from '@/components/apps/automations/run-page'
import AutomationRunsPage from '@/components/apps/automations/runs-page'
import AutomationSettingsPage from '@/components/apps/automations/settings-page'
import AutomationTemplatesPage from '@/components/apps/automations/templates-page'
import AutomationWorkflowPage from '@/components/apps/automations/workflow-page'
import AutomationWorkflowsPage from '@/components/apps/automations/workflows-page'
import BackInStockCampaignPage from '@/components/apps/back-in-stock/campaign-page'
import OverviewPage from '@/components/apps/back-in-stock/overview-page'
import SignupsList from '@/components/apps/back-in-stock/signups-list'
import BluedartConnectPage from '@/components/apps/bluedart/connect-page'
import BluedartOverviewPage from '@/components/apps/bluedart/overview-page'
import CartUpsellAnalyticsPage from '@/components/apps/cart-upsell/analytics-page'
import CartUpsellCartsPage from '@/components/apps/cart-upsell/carts-page'
import CartUpsellDiscountBuilderPage from '@/components/apps/cart-upsell/discount-builder-page'
import CartUpsellDiscountsPage from '@/components/apps/cart-upsell/discounts-page'
import CartUpsellEditorPage from '@/components/apps/cart-upsell/editor-page'
import CartUpsellHomePage from '@/components/apps/cart-upsell/home-page'
import CartUpsellOffersPage from '@/components/apps/cart-upsell/offers-page'
import CartUpsellSettingsPage from '@/components/apps/cart-upsell/settings-page'
import CartUpsellSetupPage from '@/components/apps/cart-upsell/setup-page'
import CartUpsellStickyPage from '@/components/apps/cart-upsell/sticky-page'
import CartUpsellSuggestionEditPage from '@/components/apps/cart-upsell/suggestion-edit-page'
import CartUpsellSuggestionsPage from '@/components/apps/cart-upsell/suggestions-page'
import CashfreeConnectPage from '@/components/apps/cashfree/connect-page'
import CashfreeOverviewPage from '@/components/apps/cashfree/overview-page'
import ChatwootCustomerCard from '@/components/apps/chatwoot/customer-card'
import ChatwootOrderCard from '@/components/apps/chatwoot/order-card'
import ChatwootSettingsPage from '@/components/apps/chatwoot/settings-page'
import CodRtoOrderCard from '@/components/apps/cod-rto/order-card'
import CodRtoOverviewPage from '@/components/apps/cod-rto/overview-page'
import CodRtoReturnReasonsPage from '@/components/apps/cod-rto/return-reasons-page'
import CodRtoRiskyOrdersPage from '@/components/apps/cod-rto/risky-orders-page'
import CodRtoSettingsPage from '@/components/apps/cod-rto/settings-page'
import DecentroConnectPage from '@/components/apps/decentro/connect-page'
import DecentroOverviewPage from '@/components/apps/decentro/overview-page'
import DelhiveryConnectPage from '@/components/apps/delhivery/connect-page'
import DelhiveryOverviewPage from '@/components/apps/delhivery/overview-page'
import DelhiveryPickupLocationsPage from '@/components/apps/delhivery/pickup-locations-page'
import DelhiveryPickupsPage from '@/components/apps/delhivery/pickups-page'
import DelhiveryRechargeButton from '@/components/apps/delhivery/recharge-button'
import DelhiveryShipmentsPage from '@/components/apps/delhivery/shipments-page'
import DeliveryOptionsHeaderAction from '@/components/apps/delivery-options/header-action'
import DeliveryOptionPage from '@/components/apps/delivery-options/option-page'
import DeliveryOptionsPage from '@/components/apps/delivery-options/options-page'
import DeliveryOptionsOverviewPage from '@/components/apps/delivery-options/overview-page'
import DeliveryRoutesPage from '@/components/apps/delivery-options/routes-page'
import DeliveryRulesPage from '@/components/apps/delivery-options/rules-page'
import DhlExpressConnectPage from '@/components/apps/dhl-express/connect-page'
import DhlExpressOverviewPage from '@/components/apps/dhl-express/overview-page'
import DtdcConnectPage from '@/components/apps/dtdc/connect-page'
import DtdcOverviewPage from '@/components/apps/dtdc/overview-page'
import EkartConnectPage from '@/components/apps/ekart/connect-page'
import EkartOverviewPage from '@/components/apps/ekart/overview-page'
import EmiGatewaysPage from '@/components/apps/emi/gateways-page'
import EmiOffersPage from '@/components/apps/emi/offers-page'
import EmiOverviewPage from '@/components/apps/emi/overview-page'
import EmiPlacementsPage from '@/components/apps/emi/placements-page'
import FedexConnectPage from '@/components/apps/fedex/connect-page'
import FedexOverviewPage from '@/components/apps/fedex/overview-page'
import SubmissionsList from '@/components/apps/forms/submissions-list'
import GrowthbookExperimentsPage from '@/components/apps/growthbook/experiments-page'
import GstExportButton from '@/components/apps/gst-invoices/gst-export-button'
import InvoiceDetail from '@/components/apps/gst-invoices/invoice-detail'
import InvoicesList from '@/components/apps/gst-invoices/invoices-list'
import GstOrderCard from '@/components/apps/gst-invoices/order-card'
import ProductsTaxPage from '@/components/apps/gst-invoices/products-tax-page'
import QueuePage from '@/components/apps/gst-invoices/queue-page'
import ReturnsPage from '@/components/apps/gst-invoices/returns-page'
import GstSettingsHome from '@/components/apps/gst-invoices/settings-home'
import GstSettingsSectionPage from '@/components/apps/gst-invoices/settings-section-page'
import IndiaPostConnectPage from '@/components/apps/india-post/connect-page'
import IndiaPostLabelPage from '@/components/apps/india-post/label-page'
import IndiaPostOverviewPage from '@/components/apps/india-post/overview-page'
import LoyaltyActivityPage from '@/components/apps/loyalty/activity-page'
import LoyaltyAnalyticsPage from '@/components/apps/loyalty/analytics-page'
import LoyaltyCampaignEditor from '@/components/apps/loyalty/campaign-editor'
import LoyaltyCampaignsPage from '@/components/apps/loyalty/campaigns-page'
import LoyaltyCustomerCard from '@/components/apps/loyalty/customer-card'
import LoyaltyEmailsPage from '@/components/apps/loyalty/emails-page'
import LoyaltyMembersPage from '@/components/apps/loyalty/members-page'
import LoyaltyOverviewPage from '@/components/apps/loyalty/overview-page'
import LoyaltyPlacementsPage from '@/components/apps/loyalty/placements-page'
import LoyaltyProgramPage from '@/components/apps/loyalty/program/program-page'
import LoyaltyRewardPage from '@/components/apps/loyalty/reward/reward-page'
import MeilisearchPage from '@/components/apps/meilisearch/settings-page'
import SesConnectPage from '@/components/apps/messages/ses-connect-page'
import WhatsappConnectPage from '@/components/apps/messages/whatsapp-connect-page'
import PixelEventLogPage from '@/components/apps/pixels/event-log-page'
import PixelsPage from '@/components/apps/pixels/pixels-page'
import QuantityBreakDealPage from '@/components/apps/quantity-breaks/deal-page'
import QuantityBreakDealsPage from '@/components/apps/quantity-breaks/deals-page'
import QuantityBreakOverviewPage from '@/components/apps/quantity-breaks/overview-page'
import QuantityBreakSettingsPage from '@/components/apps/quantity-breaks/settings-page'
import RapidshypConnectPage from '@/components/apps/rapidshyp/connect-page'
import RapidshypOverviewPage from '@/components/apps/rapidshyp/overview-page'
import RapidshypPickupLocationsPage from '@/components/apps/rapidshyp/pickup-locations-page'
import RapidshypRechargeButton from '@/components/apps/rapidshyp/recharge-button'
import RazorpayConnectPage from '@/components/apps/razorpay/connect-page'
import RazorpayOverviewPage from '@/components/apps/razorpay/overview-page'
import ReviewsImportPage from '@/components/apps/reviews/import-page'
import ReviewsQrPage from '@/components/apps/reviews/qr-page'
import ReviewsQuestionsPage from '@/components/apps/reviews/questions-page'
import ReviewDetail from '@/components/apps/reviews/review-detail'
import ReviewsPage from '@/components/apps/reviews/reviews-page'
import ReviewsSettingsPage from '@/components/apps/reviews/settings-page'
import S3ConnectPage from '@/components/apps/s3/connect-page'
import SearchBoostsPage from '@/components/apps/search/boosts-page'
import SearchFiltersPage from '@/components/apps/search/filters-page'
import SearchOverviewPage from '@/components/apps/search/overview-page'
import SearchRecommendationEditor from '@/components/apps/search/recommendation-editor'
import SearchRecommendationsPage from '@/components/apps/search/recommendations-page'
import SearchSynonymsPage from '@/components/apps/search/synonyms-page'
import SearchConsoleAlmostPageOne from '@/components/apps/search-console/almost-page-one-page'
import SearchConsoleLosingTraffic from '@/components/apps/search-console/losing-traffic-page'
import SearchConsoleOverview from '@/components/apps/search-console/overview-page'
import SearchConsolePages from '@/components/apps/search-console/pages-page'
import SearchConsoleSearches from '@/components/apps/search-console/searches-page'
import SearchConsoleSettings from '@/components/apps/search-console/settings-page'
import SearchConsoleSitemaps from '@/components/apps/search-console/sitemaps-page'
import ShadowfaxConnectPage from '@/components/apps/shadowfax/connect-page'
import ShadowfaxOverviewPage from '@/components/apps/shadowfax/overview-page'
import ShipglobalConnectPage from '@/components/apps/shipglobal/connect-page'
import ShipglobalOverviewPage from '@/components/apps/shipglobal/overview-page'
import ShiprocketConnectPage from '@/components/apps/shiprocket/connect-page'
import ShiprocketOverviewPage from '@/components/apps/shiprocket/overview-page'
import ShipwayConnectPage from '@/components/apps/shipway/connect-page'
import ShipwayOverviewPage from '@/components/apps/shipway/overview-page'
import ShipwayRechargeButton from '@/components/apps/shipway/recharge-button'
import ConnectHeaderButton from '@/components/apps/shopify-import/connect-header-button'
import ConnectPage from '@/components/apps/shopify-import/connect-page'
import CsvPage from '@/components/apps/shopify-import/csv-page'
import ImportsPage from '@/components/apps/shopify-import/imports-page'
import RunPage from '@/components/apps/shopify-import/run-page'
import ShopifySettingsPage from '@/components/apps/shopify-import/settings-page'
import SnapmintConnectPage from '@/components/apps/snapmint/connect-page'
import SnapmintOverviewPage from '@/components/apps/snapmint/overview-page'
import SocialAccountsPage from '@/components/apps/social/accounts-page'
import SocialAutomationsPage from '@/components/apps/social/automations-page'
import SocialCalendarPage from '@/components/apps/social/calendar-page'
import SocialComposerPage from '@/components/apps/social/composer-page'
import SocialHomePage from '@/components/apps/social/home-page'
import SocialQueuePage from '@/components/apps/social/queue-page'
import SocialSettingsPage from '@/components/apps/social/settings-page'
import SocialWelcomePage from '@/components/apps/social/welcome-page'
import UmamiSettingsPage from '@/components/apps/umami/settings-page'
import VelocityConnectPage from '@/components/apps/velocity/connect-page'
import VelocityOverviewPage from '@/components/apps/velocity/overview-page'
import WhatsappAutomationsPage from '@/components/apps/whatsapp/automations-page'
import WhatsappChatWidgetPage from '@/components/apps/whatsapp/chat-widget-page'
import WhatsappConnectHeaderButton from '@/components/apps/whatsapp/connect-header-button'
import WhatsappHomePage from '@/components/apps/whatsapp/home-page'
import WhatsappMessagesPage from '@/components/apps/whatsapp/messages-page'
import WhatsappSettingsPage from '@/components/apps/whatsapp/settings-page'
import WhatsappTemplatesPage from '@/components/apps/whatsapp/templates-page'
import XpressbeesConnectPage from '@/components/apps/xpressbees/connect-page'
import XpressbeesOverviewPage from '@/components/apps/xpressbees/overview-page'
import YearRecapSettingsPage from '@/components/apps/year-recap/settings-page'
import AutomationsCustomerCard from '@/components/automations/records/customer-card'
import AutomationsOrderCard from '@/components/automations/records/order-card'

/** What a page of an app receives: the dynamic segments of its path, e.g. `{ id }`. */
export type AppPageProps = { params: Record<string, string> }

/**
 * Admin screens contributed by installed apps, keyed by plugin id. The
 * manifest (server) declares the pages (`admin.pages`) and the order and customer cards;
 * the components live here so server code never imports React. Pages render
 * under `/apps/<pluginId>/<path>` inside the app shell, only for stores that
 * installed the app.
 */
type AdminApp = {
  /** Keyed by the manifest page path, e.g. `''`, `'settings'`, `'invoices/[id]'`. */
  pages: Record<string, ComponentType<AppPageProps>>
  OrderCard?: ComponentType<{ orderId: string }>
  /** A card on the customer detail page (manifest `admin.customerDetailCard`). */
  CustomerCard?: ComponentType<{ customerId: string }>
  /** A button in the app header beside the more menu, on every tab. */
  HeaderAction?: ComponentType
  /**
   * Pages drawn edge to edge without the app header and tabs, for full-screen tools such as
   * the Automations workflow editor (Shopify Flow's editor fills the window too), and Connect
   * pages, which draw their own header with the way back to the app.
   */
  fullPages?: readonly string[]
  /**
   * Full pages that also drop the app frame's top bar: editors with their own top bar that fill
   * the window. Every other page, full or not, sits under the bar (owner, 1 Dec 2026).
   */
  frameless?: readonly string[]
  /**
   * Pages whose own header draws the app's actions (its status and primary buttons), so the
   * app frame's top bar shows none of them; the bar keeps the app's "…" menu.
   */
  ownHeader?: readonly string[]
  /**
   * Pages that show the app's setup in their own setup bar (Loyalty's layout) with its one
   * Connect button, so the frame leaves out its "Needs setup" banner (the error banner stays).
   */
  ownSetup?: readonly string[]
}

export const ADMIN_APPS: Record<string, AdminApp> = {
  affiliates: {
    pages: {
      '': AffiliatesOverview,
      affiliates: AffiliatesList,
      'affiliates/[id]': AffiliateDetail,
      programs: AffiliatePrograms,
      'programs/[id]': AffiliateProgramEditor,
      commissions: CommissionsList,
      creatives: AffiliateCreatives,
      payouts: AffiliatePayouts,
      settings: AffiliateSettings,
    },
  },
  automations: {
    pages: {
      '': AutomationWorkflowsPage,
      templates: AutomationTemplatesPage,
      runs: AutomationRunsPage,
      approvals: AutomationApprovalsPage,
      settings: AutomationSettingsPage,
      'workflows/[id]': AutomationWorkflowPage,
      'runs/[id]': AutomationRunPage,
    },
    fullPages: ['workflows/[id]'],
    frameless: ['workflows/[id]'],
    OrderCard: AutomationsOrderCard,
    CustomerCard: AutomationsCustomerCard,
  },
  'back-in-stock': {
    pages: {
      '': OverviewPage,
      campaign: BackInStockCampaignPage,
      signups: SignupsList,
    },
  },
  bluedart: {
    pages: {
      '': BluedartOverviewPage,
      connect: BluedartConnectPage,
    },
    fullPages: ['connect'],
  },
  cashfree: {
    pages: {
      '': CashfreeOverviewPage,
      connect: CashfreeConnectPage,
    },
    fullPages: ['connect'],
  },
  chatwoot: {
    pages: { '': ChatwootSettingsPage },
    OrderCard: ChatwootOrderCard,
    CustomerCard: ChatwootCustomerCard,
  },
  'cod-rto': {
    pages: {
      '': CodRtoOverviewPage,
      orders: CodRtoRiskyOrdersPage,
      returns: CodRtoReturnReasonsPage,
      settings: CodRtoSettingsPage,
    },
    OrderCard: CodRtoOrderCard,
  },
  'delivery-options': {
    HeaderAction: DeliveryOptionsHeaderAction,
    pages: {
      '': DeliveryOptionsOverviewPage,
      options: DeliveryOptionsPage,
      routes: DeliveryRoutesPage,
      rules: DeliveryRulesPage,
      'options/[id]': DeliveryOptionPage,
    },
  },
  decentro: {
    pages: {
      '': DecentroOverviewPage,
      connect: DecentroConnectPage,
    },
    fullPages: ['connect'],
  },
  'cart-upsell': {
    pages: {
      '': CartUpsellHomePage,
      carts: CartUpsellCartsPage,
      editor: CartUpsellEditorPage,
      setup: CartUpsellSetupPage,
      offers: CartUpsellOffersPage,
      suggestions: CartUpsellSuggestionsPage,
      'suggestions/[id]': CartUpsellSuggestionEditPage,
      analytics: CartUpsellAnalyticsPage,
      discounts: CartUpsellDiscountsPage,
      'discounts/[id]': CartUpsellDiscountBuilderPage,
      'sticky-cart': CartUpsellStickyPage,
      settings: CartUpsellSettingsPage,
      // The old Help link opens Settings, where Help now lives.
      help: CartUpsellSettingsPage,
    },
    // Upcart's editor fills the window under its own top bar (cart switcher, Publish).
    fullPages: ['editor'],
    frameless: ['editor'],
  },
  'year-recap': {
    pages: { '': YearRecapSettingsPage },
  },
  'quantity-breaks': {
    pages: {
      '': QuantityBreakOverviewPage,
      deals: QuantityBreakDealsPage,
      'deals/[id]': QuantityBreakDealPage,
      settings: QuantityBreakSettingsPage,
    },
  },
  loyalty: {
    pages: {
      '': LoyaltyProgramPage,
      overview: LoyaltyOverviewPage,
      placements: LoyaltyPlacementsPage,
      'rewards/[id]': LoyaltyRewardPage,
      members: LoyaltyMembersPage,
      activity: LoyaltyActivityPage,
      analytics: LoyaltyAnalyticsPage,
      campaigns: LoyaltyCampaignsPage,
      'campaigns/[id]': LoyaltyCampaignEditor,
      emails: LoyaltyEmailsPage,
    },
    CustomerCard: LoyaltyCustomerCard,
  },
  social: {
    pages: {
      '': SocialHomePage,
      calendar: SocialCalendarPage,
      posts: SocialQueuePage,
      'posts/new': SocialComposerPage,
      'posts/[id]': SocialComposerPage,
      automations: SocialAutomationsPage,
      accounts: SocialAccountsPage,
      settings: SocialSettingsPage,
      welcome: SocialWelcomePage,
    },
    fullPages: ['welcome'],
    // No floating "…" over the pages (owner, 29 Nov 2026): Settings is in the app's sidebar.
    ownHeader: [
      '',
      'calendar',
      'posts',
      'posts/new',
      'posts/[id]',
      'automations',
      'accounts',
      'settings',
    ],
  },
  snapmint: {
    pages: {
      '': SnapmintOverviewPage,
      connect: SnapmintConnectPage,
    },
    // Inside the app frame like Loyalty and Affiliates (owner, 8 Dec 2026).
    ownSetup: ['', 'connect'],
  },
  velocity: {
    pages: {
      '': VelocityOverviewPage,
      connect: VelocityConnectPage,
    },
    // The same app frame as Snapmint.
    ownSetup: ['', 'connect'],
  },
  delhivery: {
    pages: {
      '': DelhiveryOverviewPage,
      shipments: DelhiveryShipmentsPage,
      pickups: DelhiveryPickupsPage,
      'pickup-locations': DelhiveryPickupLocationsPage,
      connect: DelhiveryConnectPage,
    },
    fullPages: ['connect'],
    HeaderAction: DelhiveryRechargeButton,
  },
  dtdc: {
    pages: {
      '': DtdcOverviewPage,
      connect: DtdcConnectPage,
    },
    fullPages: ['connect'],
  },
  ekart: {
    pages: {
      '': EkartOverviewPage,
      connect: EkartConnectPage,
    },
    fullPages: ['connect'],
  },
  'emi-pay-later': {
    pages: {
      '': EmiOverviewPage,
      gateways: EmiGatewaysPage,
      placements: EmiPlacementsPage,
      offers: EmiOffersPage,
    },
  },
  forms: {
    pages: {
      '': SubmissionsList,
    },
  },
  pixels: {
    pages: {
      '': PixelsPage,
      events: PixelEventLogPage,
    },
  },
  search: {
    pages: {
      '': SearchOverviewPage,
      synonyms: SearchSynonymsPage,
      filters: SearchFiltersPage,
      boosts: SearchBoostsPage,
      recommendations: SearchRecommendationsPage,
      'recommendations/[productId]': SearchRecommendationEditor,
    },
  },
  'google-search-console': {
    pages: {
      '': SearchConsoleOverview,
      searches: SearchConsoleSearches,
      pages: SearchConsolePages,
      'almost-page-one': SearchConsoleAlmostPageOne,
      'losing-traffic': SearchConsoleLosingTraffic,
      sitemaps: SearchConsoleSitemaps,
      settings: SearchConsoleSettings,
    },
  },
  'dhl-express': {
    pages: {
      '': DhlExpressOverviewPage,
      connect: DhlExpressConnectPage,
    },
  },
  fedex: {
    pages: {
      '': FedexOverviewPage,
      connect: FedexConnectPage,
    },
  },
  shipglobal: {
    pages: {
      '': ShipglobalOverviewPage,
      connect: ShipglobalConnectPage,
    },
    ownSetup: ['', 'connect'],
  },
  'gst-invoices': {
    HeaderAction: GstExportButton,
    // The Queue's header holds Export GSTR-1, the one "…" menu and Issue all (owner, 28 Nov 2026).
    ownHeader: [''],
    pages: {
      '': QueuePage,
      invoices: InvoicesList,
      'invoices/[id]': InvoiceDetail,
      reports: ReturnsPage,
      products: ProductsTaxPage,
      settings: GstSettingsHome,
      // Business details, Invoice design, Documents, Numbering, Issuing & exports (owner, 4 Dec 2026).
      'settings/[section]': GstSettingsSectionPage,
    },
    OrderCard: GstOrderCard,
  },
  'india-post': {
    pages: {
      '': IndiaPostOverviewPage,
      connect: IndiaPostConnectPage,
      'labels/[waybill]': IndiaPostLabelPage,
    },
    fullPages: ['connect'],
  },
  // Laid out like Delhivery, the baseline courier app (owner, 23 Dec 2026).
  rapidshyp: {
    pages: {
      '': RapidshypOverviewPage,
      'pickup-locations': RapidshypPickupLocationsPage,
      connect: RapidshypConnectPage,
    },
    fullPages: ['connect'],
    HeaderAction: RapidshypRechargeButton,
  },
  razorpay: {
    pages: {
      '': RazorpayOverviewPage,
      connect: RazorpayConnectPage,
    },
    fullPages: ['connect'],
  },
  reviews: {
    pages: {
      '': ReviewsPage,
      import: ReviewsImportPage,
      settings: ReviewsSettingsPage,
      'reviews/[id]': ReviewDetail,
      'qr/[target]': ReviewsQrPage,
      questions: ReviewsQuestionsPage,
    },
  },
  s3: {
    pages: {
      '': S3ConnectPage,
    },
    fullPages: ['connect'],
  },
  ses: {
    pages: {
      '': SesConnectPage,
      connect: SesConnectPage,
    },
  },
  shadowfax: {
    pages: {
      '': ShadowfaxOverviewPage,
      connect: ShadowfaxConnectPage,
    },
    fullPages: ['connect'],
  },
  shiprocket: {
    pages: {
      '': ShiprocketOverviewPage,
      connect: ShiprocketConnectPage,
    },
    fullPages: ['connect'],
  },
  // Laid out like Delhivery; no Pickup locations (Shipway picks a warehouse id on Connect).
  shipway: {
    pages: {
      '': ShipwayOverviewPage,
      connect: ShipwayConnectPage,
    },
    fullPages: ['connect'],
    HeaderAction: ShipwayRechargeButton,
  },
  whatsapp: {
    HeaderAction: WhatsappConnectHeaderButton,
    pages: {
      // Redesigned 12 Dec 2026 after CK: WhatsApp Marketing & Chat (Carthike): Home, Automations,
      // Templates, the message log, Chat widget and Settings with the connection card.
      '': WhatsappHomePage,
      automations: WhatsappAutomationsPage,
      templates: WhatsappTemplatesPage,
      messages: WhatsappMessagesPage,
      'chat-widget': WhatsappChatWidgetPage,
      settings: WhatsappSettingsPage,
      connect: WhatsappConnectPage,
    },
  },
  'shopify-import': {
    HeaderAction: ConnectHeaderButton,
    pages: {
      '': ImportsPage,
      csv: CsvPage,
      connect: ConnectPage,
      settings: ShopifySettingsPage,
      'runs/[id]': RunPage,
    },
  },
  growthbook: {
    pages: { '': GrowthbookExperimentsPage },
  },
  umami: {
    pages: { '': UmamiSettingsPage },
  },
  meilisearch: {
    pages: { '': MeilisearchPage },
  },
  xpressbees: {
    pages: {
      '': XpressbeesOverviewPage,
      connect: XpressbeesConnectPage,
    },
    fullPages: ['connect'],
  },
}

/**
 * The manifest page matching a path under the app root, with its params:
 * `invoices/abc` matches `invoices/[id]` with `{ id: 'abc' }`.
 */
export function matchAppPage<T extends { path: string }>(
  pages: readonly T[],
  segments: readonly string[],
): { page: T; params: Record<string, string> } | null {
  for (const page of pages) {
    const pattern = page.path === '' ? [] : page.path.split('/')
    if (pattern.length !== segments.length) continue
    const params: Record<string, string> = {}
    const ok = pattern.every((part, i) => {
      const seg = segments[i] ?? ''
      const dyn = /^\[(\w+)\]$/.exec(part)
      if (dyn?.[1]) {
        params[dyn[1]] = seg
        return true
      }
      return part === seg
    })
    if (ok) return { page, params }
  }
  return null
}
