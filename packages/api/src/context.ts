import type { MerchantAuth } from '@commerce/auth'
import type {
  AiBulkQueue,
  ApiPrincipal,
  AppEventQueue,
  AppJobQueue,
  ChannelSyncQueue,
  HealthStore,
  MediaProcessQueue,
  NotificationQueue,
  PlatformCodeSender,
  PurchaseDocumentQueue,
  PushQueue,
  RateLimitStore,
  StoreExportQueue,
  ThemeConvertQueue,
  ThemeScreenshotQueue,
} from '@commerce/core'
import type { AutomationStepQueue } from '@commerce/core/automations/server'
import type { PubSubPublisher } from '@commerce/core/inbox/server'
import type { Db } from '@commerce/db'
import type { ErrorReporter } from '@commerce/observability'
import type { RequestMemo } from './procedures/request-memo'

/** What the host (admin app) provides per request. */
export type ApiContext = {
  db: Db
  auth: MerchantAuth
  headers: Headers
  /** Order events for the worker. Tests pass an in-memory stub. */
  notifications: NotificationQueue
  /** Lifecycle events for installed apps (refunds); absent in tests that do not need them. */
  appEvents?: AppEventQueue | undefined
  /** Background jobs installed apps queue for themselves (PDF renders, email batches). */
  appJobs?: AppJobQueue | undefined
  /** Upload-time image pipeline job (worker). Absent in tests that do not exercise media confirm; the row is then left `processing` for the backfill script to pick up. */
  mediaProcess?: MediaProcessQueue | undefined
  /** Smaller storefront copies of uploaded videos (worker, one encode at a time). Absent in tests: nothing is queued, and the worker's hourly backfill makes the copy later. */
  mediaVideo?: MediaProcessQueue | undefined
  /** Full store exports, built by the worker. Absent in tests: the export is then built in the request. */
  storeExport?: StoreExportQueue | undefined
  /** Home page pictures of themes, taken by the worker after Publish and Save. Absent in tests: nothing is queued. */
  themeScreenshots?: ThemeScreenshotQueue | undefined
  /** Shopify theme → one-file sections, by worker-rs after an import or a code publish. Absent in tests: nothing is queued. */
  themeConvert?: ThemeConvertQueue | undefined
  /** Bulk "Write with AI" runs, worked through by the worker. Absent in tests: the run happens in the request. */
  aiBulk?: AiBulkQueue | undefined
  /** AI reads of uploaded purchase documents, done by the worker. Absent in tests: the read happens in the request. */
  purchaseDocuments?: PurchaseDocumentQueue | undefined
  /** Sales-channel catalog syncs (after Connect, "Sync now"). Absent in tests: nothing is queued. */
  channelSync?: ChannelSyncQueue | undefined
  /** Staff browser push, sent by the worker ("Send a test"). Absent in tests: the test button refuses. */
  push?: PushQueue | undefined
  /** Automations step jobs (Run automation, approvals, retry). Absent in tests: the worker's tick picks the runs up. */
  automationSteps?: AutomationStepQueue | undefined
  /** Live storefront visitors from Dragonfly; absent in tests, the dashboard then shows zeros. */
  visitors?: VisitorSource
  /** Reports an unexpected procedure error (never an intentional ORPCError) to Sentry. No-op in tests. */
  reportError?: ErrorReporter | undefined
  /** Backs per-store rate limits (e.g. the Connect page's "Test connection" button). Falls back to an in-process store when absent, which is fine for tests but not for a multi-instance deployment. */
  rateLimit?: RateLimitStore | undefined
  /** The platform email account for account notices (email changed). Absent: the process's own (`getPlatformEmail`). Tests pass a fake. */
  platformEmail?: PlatformCodeSender | undefined
  /** One request's session and membership answers, shared by every call in it. Absent (tests,
   *  scripts): each call looks them up itself. Never reuse one across requests. */
  memo?: RequestMemo | undefined
  /** Set only by the bearer-token routes (`/api/v1`): the access token's member and what the
   *  token allows. Store procedures then run as that member, capped by the token's areas;
   *  account and other session-only procedures refuse it (`procedures/base.ts`). */
  apiPrincipal?: ApiPrincipal | undefined
  /** Set while an approved change runs as the approver (`runAdminAction`): a "Needs approval"
   *  tick that would hold it back is reported to `approveAction` instead of queuing it again. */
  approvalReplay?: boolean | undefined
  /** Inbox realtime: publishes to Redis pub/sub after a write commits. Absent in tests: nothing is published (clients catch up by replay or polling). */
  inboxPublisher?: PubSubPublisher | undefined
  /** `fetch` for GitHub's issues API ("Report a bug"). Absent: the global fetch. Tests pass a fake so they never reach GitHub. */
  githubFetch?: typeof fetch | undefined
  /** The platform console's connection: the OWNER role, which sees every store. Only the admin's
   *  cookie routes pass it; the bearer-token and MCP routes never do, so `platform.*` answers
   *  "not found" there whatever the caller is. Every query on it is read-only (`platformRead`). */
  platformDb?: Db | undefined
  /** Platform staff emails. Absent: `PLATFORM_ADMIN_EMAILS` from the environment. Tests pass a list. */
  platformStaff?: readonly string[] | undefined
  /** The Delivery options app's courier health (breaker, recent calls, backup share) in Redis,
   *  as checkout writes it. Absent (tests, the bearer-token API): the app page shows no health line. */
  deliveryHealth?: HealthStore | undefined
  /** Background job counts per worker queue, for the console's Overview. Absent: not shown. */
  queueHealth?: (() => Promise<QueueHealth[]>) | undefined
  /** Step-up re-auth (A5): when true, a browser session must have re-verified within the window
   *  before a `sensitive` action runs; otherwise the call is refused with `STEP_UP_REQUIRED` and
   *  the admin re-auth dialog opens. Off (absent/false) by default, and never applies to access
   *  tokens or MCP (they carry no real session to step up). The admin host sets it from
   *  `STEP_UP_ENFORCE` (read through `loadEnv`, never straight from `process.env`). */
  stepUpEnforce?: boolean | undefined
  /** The admin's own URL (`ADMIN_URL`), pinned server-side as the passkey rpID/origin for
   *  step-up — never read from the request. Absent: step-up by passkey is unavailable (tests
   *  that exercise it pass one). */
  appUrl?: string | undefined
}

/** One worker queue's job counts (BullMQ), as the platform console shows them. */
export type QueueHealth = {
  name: string
  waiting: number
  active: number
  delayed: number
  failed: number
  /** When the oldest waiting job was added; null when none waits. */
  oldestWaitingAt: Date | null
}

export type LiveVisitors = {
  /** Unique visitors across the last 30 minutes. */
  last30: number
  /**
   * Unique visitors across the last 5 minutes: the home page's "live now", Shopify's "right now"
   * window. Absent in test doubles, which then read zero.
   */
  now?: number
  /** Unique visitors per minute, oldest first, 30 entries. */
  perMinute: number[]
}

export type DailyVisitors = {
  /** Unique visitors per requested day, oldest first. */
  perDay: number[]
  /** Unique visitors across the whole span, de-duplicated. */
  total: number
}

export type VisitorSource = {
  live(storeId: string): Promise<LiveVisitors>
  /** Sessions per IST day for the analytics section; absent in tests, which then read zero. */
  daily?(storeId: string, days: string[]): Promise<DailyVisitors>
}
