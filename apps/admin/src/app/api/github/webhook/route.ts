import { loadEnv } from '@commerce/config'
import {
  bugReportSyncDeps,
  checkRateLimit,
  createRedisRateLimitStore,
  GITHUB_WEBHOOK_RATE_KEY,
  GITHUB_WEBHOOK_RULE,
  githubDeliverySeen,
  handleGithubWebhook,
  rememberGithubDelivery,
  storeNotificationChannels,
} from '@commerce/core'
import { registriesForStore } from '@commerce/core/registries'
import { logger } from '@commerce/observability/logging'
import { sharedRedis } from '@commerce/queue'
import { db } from '@/lib/db'

/**
 * GitHub → "Report a bug" statuses (Account → My reports). The repository's webhook sends
 * Issues, Issue comments, Pushes and Pull requests here, signed with GITHUB_WEBHOOK_SECRET
 * (`X-Hub-Signature-256`); anything unsigned is refused. Unset secret: 404. Developer docs:
 * Operations > Bug reports.
 *
 * The rate limit (300 a minute, `ratelimit:github-webhook:deliveries`) and the recent delivery
 * ids (500, `github-webhook:seen`) live in Redis (`bug-reports/webhook-state.ts`), so every
 * process answering this address (api-rs too) counts and skips repeats the same way.
 */
export async function POST(request: Request) {
  const env = loadEnv(process.env)
  if (!env.GITHUB_WEBHOOK_SECRET) return new Response('Not found', { status: 404 })
  const redis = sharedRedis(env.REDIS_URL)
  const limit = await checkRateLimit(
    createRedisRateLimitStore(redis),
    GITHUB_WEBHOOK_RATE_KEY,
    GITHUB_WEBHOOK_RULE,
  )
  if (!limit.ok) return new Response('Too many requests', { status: 429 })

  const rawBody = await request.text()
  const event = request.headers.get('x-github-event') ?? ''
  const deliveryId = request.headers.get('x-github-delivery')
  if (deliveryId && (await githubDeliverySeen(redis, deliveryId)))
    return Response.json({ ok: true, duplicate: true })
  const outcome = await handleGithubWebhook(
    db(),
    { event, rawBody, signature: request.headers.get('x-hub-signature-256') },
    {
      secret: env.GITHUB_WEBHOOK_SECRET,
      // One webhook on each repository when they differ: issues from one, releases from the other.
      repo: { issues: env.GITHUB_ISSUES_REPO, code: env.GITHUB_CODE_REPO },
      deps: bugReportSyncDeps({
        token: env.GITHUB_ISSUES_TOKEN,
        repo: env.GITHUB_ISSUES_REPO,
        codeRepo: env.GITHUB_CODE_REPO,
        adminUrl: env.ADMIN_URL,
        // The reporter's WhatsApp goes through the store's own WhatsApp channel.
        storeChannels: async (tx, storeId) =>
          storeNotificationChannels(tx, storeId, {
            registry: (await registriesForStore(tx, storeId)).notifications,
            settingsSecret: env.SETTINGS_SECRET,
          }),
      }),
    },
  )
  // Only a signed, applied delivery counts as seen, so a forged id cannot block the real one.
  if (outcome.ok && deliveryId) await rememberGithubDelivery(redis, deliveryId)
  if (!outcome.ok) {
    return new Response(outcome.reason === 'bad_signature' ? 'Bad signature' : 'Bad JSON', {
      status: outcome.reason === 'bad_signature' ? 401 : 400,
    })
  }
  if (outcome.updated > 0) {
    logger.info('bug reports synced from github', {
      area: 'bug-reports',
      event,
      change: outcome.change,
      updated: outcome.updated,
      notified: outcome.notified,
    })
  }
  return Response.json(outcome)
}
