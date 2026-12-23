/** SOURCE OF TRUTH: connecting a Meta ad account for Ads results — WHAT: the Facebook sign-in that asks for `ads_read` only, the callback that saves the token encrypted and lists the ad accounts, picking one, and disconnecting / WHY: read-only access kept apart from the catalog connection, so turning one off never breaks the other */
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { type Db, metaAdsAccount, metaAdsCampaign, metaAdsInsight, withStore } from '@commerce/db'
import { and, eq } from 'drizzle-orm'
import type { StoreContext } from '../context'
import { CommerceError } from '../errors'
import type { ChannelDeps } from '../sales-channels/connect'
import { META_GRAPH_VERSION } from '../sales-channels/graph-version'
import { ChannelApiError, type MetaApp, metaExchangeCode } from '../sales-channels/providers'
import { encryptSecret } from '../secrets'
import { listAdAccounts } from './graph'

/** The one permission Ads results asks for. Nothing that can publish, pause or spend. */
export const META_ADS_SCOPE = 'ads_read'

const STATE_TTL_MS = 30 * 60_000

/** What connecting needs from the host: the catalog connection's deps plus this login. */
export type MetaAdsDeps = Pick<ChannelDeps, 'fetch' | 'secret' | 'adminUrl'> & {
  app: MetaApp | null
}

/**
 * The Meta app for Ads results: the platform's app keys, with its own Facebook Login for
 * Business configuration (`META_ADS_LOGIN_CONFIG_ID`, holding `ads_read`) when one is set, else
 * a plain login that asks for `ads_read` by name.
 */
export function metaAdsApp(env: Record<string, string | undefined>): MetaApp | null {
  const appId = env.META_APP_ID?.trim()
  const appSecret = env.META_APP_SECRET?.trim()
  if (!appId || !appSecret) return null
  return { appId, appSecret, loginConfigId: env.META_ADS_LOGIN_CONFIG_ID?.trim() || null }
}

/**
 * Connect is offered once Meta allowed `ads_read` for the app (`META_ADS_READ=on`; in Meta's
 * development mode this works for the app's own people). Until then the page waits for review.
 */
export function metaAdsReadOn(env: Record<string, string | undefined>): boolean {
  return env.META_ADS_READ?.trim() === 'on' && metaAdsApp(env) !== null
}

/** The day the App Review for `ads_read` was sent (`META_ADS_REVIEW_ASKED`, YYYY-MM-DD), if set. */
export function metaAdsReviewAsked(env: Record<string, string | undefined>): string | null {
  const v = env.META_ADS_REVIEW_ASKED?.trim()
  return v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null
}

/** The same callback as the catalog connection: Meta already allows it as a redirect address. */
const callbackUrl = (adminUrl: string) =>
  `${adminUrl.replace(/\/+$/, '')}/api/channels/meta/callback`

const mac = (payload: string, secret: string) =>
  createHmac('sha256', `meta-ads-oauth:${secret}`).update(payload).digest('base64url')

/** A state that only Ads results signs: the catalog callback tells the two apart by it. */
const PREFIX = 'ads.'

export function signMetaAdsState(storeId: string, secret: string, now = new Date()): string {
  const payload = Buffer.from(
    JSON.stringify({
      storeId,
      n: randomBytes(12).toString('base64url'),
      exp: now.getTime() + STATE_TTL_MS,
    }),
  ).toString('base64url')
  return `${PREFIX}${payload}.${mac(payload, secret)}`
}

/** The store a signed Ads results state names, or null (not ours, forged or expired). */
export function verifyMetaAdsState(
  raw: string,
  secret: string,
  now = new Date(),
): { storeId: string } | null {
  if (!raw.startsWith(PREFIX)) return null
  const [payload, given] = raw.slice(PREFIX.length).split('.')
  if (!payload || !given) return null
  const expected = Buffer.from(mac(payload, secret))
  const actual = Buffer.from(given)
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) return null
  try {
    const s = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as {
      storeId?: unknown
      exp?: unknown
    }
    if (typeof s.storeId !== 'string' || typeof s.exp !== 'number' || s.exp < now.getTime())
      return null
    return { storeId: s.storeId }
  } catch {
    return null
  }
}

/** "Allow in Facebook": the sign-in address that asks for `ads_read`. */
export function metaAdsAuthorizeUrl(storeId: string, deps: MetaAdsDeps, now = new Date()): string {
  if (!deps.app) throw new CommerceError('META_ADS_OFF', 'Facebook sign-in is not set up yet.')
  const q = new URLSearchParams({
    client_id: deps.app.appId,
    redirect_uri: callbackUrl(deps.adminUrl),
    state: signMetaAdsState(storeId, deps.secret, now),
    response_type: 'code',
    ...(deps.app.loginConfigId ? { config_id: deps.app.loginConfigId } : { scope: META_ADS_SCOPE }),
  })
  return `https://www.facebook.com/${META_GRAPH_VERSION}/dialog/oauth?${q}`
}

/**
 * Back from Facebook with a code: swap it for a token, list the ad accounts it may read and save
 * both. One account is picked straight away; with several the merchant picks on the page.
 */
export async function completeMetaAdsConnect(
  db: Db,
  input: { code: string; state: string },
  deps: MetaAdsDeps,
  now = new Date(),
): Promise<{ storeId: string; picked: boolean }> {
  const s = verifyMetaAdsState(input.state, deps.secret, now)
  if (!s) throw new ChannelApiError('api', 'This sign-in link expired. Start again.')
  if (!deps.app) throw new ChannelApiError('api', 'Facebook sign-in is not set up yet.')
  const { token, expiresAt } = await metaExchangeCode(deps.fetch, deps.app, {
    code: input.code,
    redirectUri: callbackUrl(deps.adminUrl),
  })
  const accounts = await listAdAccounts(deps.fetch, deps.app, token)
  if (accounts.length === 0)
    throw new ChannelApiError(
      'api',
      'No ad account was shared. Connect again and choose your ad account in the Facebook window.',
    )
  const only = accounts.length === 1 ? accounts[0] : undefined
  const row = {
    accessToken: encryptSecret(token, deps.secret),
    expiresAt,
    choices: accounts,
    adAccountId: only?.id ?? null,
    adAccountName: only?.name ?? null,
    currency: only?.currency ?? null,
    timezone: only?.timezone ?? null,
    status: only ? ('connected' as const) : ('pick_account' as const),
    lastSyncError: null,
    updatedAt: now,
  }
  await withStore(db, s.storeId, (tx) =>
    tx
      .insert(metaAdsAccount)
      .values({ storeId: s.storeId, ...row, createdAt: now })
      .onConflictDoUpdate({ target: metaAdsAccount.storeId, set: row }),
  )
  return { storeId: s.storeId, picked: Boolean(only) }
}

/** Step 3: the ad account that runs this shop's ads, one of those Facebook shared. */
export async function pickMetaAdAccount(
  ctx: StoreContext,
  adAccountId: string,
  now = new Date(),
): Promise<void> {
  const [row] = await ctx.tx
    .select({ choices: metaAdsAccount.choices })
    .from(metaAdsAccount)
    .where(eq(metaAdsAccount.storeId, ctx.storeId))
  const picked = row?.choices.find((c) => c.id === adAccountId)
  if (!picked) throw new CommerceError('META_ADS_ACCOUNT', 'Pick one of the ad accounts shown.')
  await ctx.tx
    .update(metaAdsAccount)
    .set({
      adAccountId: picked.id,
      adAccountName: picked.name,
      currency: picked.currency,
      timezone: picked.timezone,
      status: 'connected',
      lastSyncError: null,
      updatedAt: now,
    })
    .where(eq(metaAdsAccount.storeId, ctx.storeId))
  // Numbers of another ad account must not mix with this one's.
  await clearCopiedNumbers(ctx)
}

async function clearCopiedNumbers(ctx: StoreContext) {
  await ctx.tx.delete(metaAdsInsight).where(and(eq(metaAdsInsight.storeId, ctx.storeId)))
  await ctx.tx.delete(metaAdsCampaign).where(and(eq(metaAdsCampaign.storeId, ctx.storeId)))
}

/** Disconnect: the token and every copied number go; orders keep their ad clicks. */
export async function disconnectMetaAds(ctx: StoreContext): Promise<void> {
  await clearCopiedNumbers(ctx)
  await ctx.tx.delete(metaAdsAccount).where(eq(metaAdsAccount.storeId, ctx.storeId))
}
