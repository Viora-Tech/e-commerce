export type {
  ApiContext,
  DailyVisitors,
  LiveVisitors,
  QueueHealth,
  VisitorSource,
} from './context'
export { apiTokenRefusal, isReadPath } from './mcp/action-catalogue'
export { handleMcpDownload } from './mcp/download-link'
export {
  type AuthorizeParams,
  type AuthorizeRequest,
  authorizationServerMetadata,
  checkAuthorize,
  consentStore,
  decideAuthorize,
  handleRegister,
  handleRevoke,
  handleToken,
  OAUTH_CORS,
  protectedResourceMetadata,
} from './mcp/oauth'
export { clientIp, handleMcpRequest, mcpPath, resourceMetadataUrl } from './mcp/server'
export {
  base,
  createRequestMemo,
  isNoStoreError,
  protectedProcedure,
  type RequestMemo,
  remember,
  storeProcedure,
} from './procedures'
export { type AppRouter, appRouter } from './routers/_app'
export { metaAdsDeps, queueMetaAdsSync } from './routers/meta-ads'
export { channelDeps, queueChannelSync } from './routers/sales-channels'
export type {
  AnswerChart,
  AnswerColumn,
  AnswerSnapshot,
  AnswerTable,
  CallInput,
} from './services/ai/answer-table'
export { ANSWER_REPORT_SLUG, parseSnapshot } from './services/ai/answer-table'
export type {
  AnalyticsKpi,
  AnalyticsLive,
  AnalyticsOverview,
} from './services/analytics.service'
export type {
  PaybackSummary,
  ProfitInsights,
  ReportChartPoint,
  ReportResult,
  ReportRow,
  ReportValue,
} from './services/analytics-report.service'
export {
  findReport,
  REPORT_CATEGORIES,
  REPORTS,
  type ReportCategory,
  type ReportColumn,
  type ReportColumnKind,
  type ReportDefinition,
} from './services/analytics-reports'
export type {
  AnalyticsTargetView,
  TargetSuggestion,
} from './services/analytics-targets.service'
export type { CampaignPerformanceRow } from './services/campaign-performance.service'
export type { CustomerSheetRow } from './services/customer-sheet.service'
export type {
  DashboardChartRange,
  DashboardChartsData,
  DashboardSummary,
} from './services/dashboard.service'
export type { AutopilotProposalView, AutopilotView } from './services/growth-autopilot.service'
export type {
  GrowthOutcomes,
  OutcomeKind,
  OutcomeRow,
} from './services/growth-outcomes.service'
export type { CampaignDay, CampaignLinkRow, CampaignReport } from './services/growth-report.service'
export type {
  HomeAnalytics,
  HomeCompare,
  HomeMetricFigures,
} from './services/home-analytics.service'
export type { HomeFacts, PaymentMixMethod } from './services/home-facts.service'
export type {
  CampaignRow,
  ChannelRow,
  MarketingKpi,
  MarketingOverview,
  OverviewChannel,
  SourceKey,
  SourceRow,
  StoreFunnel,
} from './services/marketing-overview.service'
export {
  normalizeSource,
  SOURCE_KEYS,
  SOURCE_LABELS,
} from './services/marketing-overview.service'
export type { OrderSheetRow } from './services/order-sheet.service'
