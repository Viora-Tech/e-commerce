import { channelDeps, metaAdsDeps, queueChannelSync, queueMetaAdsSync } from '@commerce/api'
import { loadEnv } from '@commerce/config'
import {
  ChannelApiError,
  completeChannelConnect,
  completeMetaAdsConnect,
  isAiAgent,
  memberAccess,
  verifyChannelState,
  verifyMetaAdsState,
} from '@commerce/core'
import { withStore } from '@commerce/db'
import { logger } from '@commerce/observability/logging'
import { channelSyncQueue } from '@commerce/queue'
import { type NextRequest, NextResponse } from 'next/server'
import { adminUrl } from '@/lib/admin-origin'
import { errorText } from '@/lib/api-errors'
import { getSession } from '@/lib/auth'
import { db } from '@/lib/db'
import { routes } from '@/lib/routes'

type Context = { params: Promise<{ provider: string }> }

/**
 * Meta or Google sends the merchant back here after "Connect" with a one-time `code` and our
 * signed `state` (or an error when they said no). The signed-in member must belong to the store
 * the state names; then the code becomes saved access, the catalog is found or made, and the
 * first sync is queued. The merchant lands back on the channel's page either way, with the
 * partner's reason when it refused.
 */
export async function GET(req: NextRequest, { params }: Context) {
  const { provider } = await params
  const code = req.nextUrl.searchParams.get('code')
  const raw = req.nextUrl.searchParams.get('state') ?? ''
  const deps = channelDeps()
  // Ads results signs its own state on this same address (Meta already allows it).
  const ads = provider === 'meta' ? verifyMetaAdsState(raw, deps.secret) : null
  if (ads) return adsCallback(ads.storeId, code, raw)
  const s = verifyChannelState(raw, deps.secret)
  const page = s
    ? isAiAgent(s.channel)
      ? routes.salesChannels.agentic()
      : routes.salesChannels.socialChannel(s.channel)
    : routes.salesChannels.social()
  const back = adminUrl(page)
  const done = (result: string, reason?: string) => {
    back.searchParams.set('connect', result)
    // The partner's own words ("No Google Merchant Center account found…"), shown in the toast.
    if (reason) back.searchParams.set('reason', reason.slice(0, 300))
    return NextResponse.redirect(back)
  }
  if ((provider !== 'meta' && provider !== 'google') || !s) {
    logger.warn('sales channel connect: bad or expired state', { provider })
    return done('failed')
  }
  if (!code) return done('cancelled')
  const session = await getSession()
  if (!session) return NextResponse.redirect(adminUrl(routes.login()))
  const member = await withStore(db(), s.storeId, (tx) =>
    memberAccess(tx, s.storeId, session.user.id),
  )
  if (!member) {
    logger.warn('sales channel connect: signed-in user is not a member of the store', { provider })
    return done('failed')
  }
  try {
    const r = await completeChannelConnect(db(), { provider, code, state: raw }, deps)
    await queueChannelSync(channelSyncQueue(loadEnv(process.env).REDIS_URL), r.storeId, r.channel)
    return done('connected')
  } catch (error) {
    logger.error('sales channel connect failed', {
      provider,
      channel: s.channel,
      error: errorText(error, String(error)),
    })
    return done('failed', error instanceof ChannelApiError ? error.message : undefined)
  }
}

/**
 * Back from "Allow in Facebook" on Ads results: save the `ads_read` token (encrypted) and the
 * ad accounts it may read, then the first insights sync when one account was picked.
 */
async function adsCallback(storeId: string, code: string | null, state: string) {
  const back = adminUrl(routes.salesChannels.metaAds())
  const done = (result: string, reason?: string) => {
    back.searchParams.set('connect', result)
    if (reason) back.searchParams.set('reason', reason.slice(0, 300))
    return NextResponse.redirect(back)
  }
  if (!code) return done('cancelled')
  const session = await getSession()
  if (!session) return NextResponse.redirect(adminUrl(routes.login()))
  const member = await withStore(db(), storeId, (tx) => memberAccess(tx, storeId, session.user.id))
  if (!member) {
    logger.warn('meta ads connect: signed-in user is not a member of the store')
    return done('failed')
  }
  try {
    const r = await completeMetaAdsConnect(db(), { code, state }, metaAdsDeps())
    if (r.picked) await queueMetaAdsSync(channelSyncQueue(loadEnv(process.env).REDIS_URL), storeId)
    return done('connected')
  } catch (error) {
    logger.error('meta ads connect failed', { error: errorText(error, String(error)) })
    return done('failed', error instanceof ChannelApiError ? error.message : undefined)
  }
}
