/** SOURCE OF TRUTH: sales channel catalog sync — WHAT: build, send and delete items per connection / WHY: no transaction stays open while a platform answers */
/**
 * The catalog sync for one platform connection (`meta`, `google`, `openai`): build the items,
 * send what changed (deleting what left; for Google also items unsent for 20+ days, see
 * refresh.ts), and move each channel on it through its states:
 * `first_sync`/`connected` → `syncing` → `connected`, or `error` with the platform's words, or
 * `expired` when the access lapsed. Runs from the worker (every few hours, and "Sync now");
 * no database transaction stays open while a platform answers.
 */
import {
  type ChannelProvider,
  channelConnection,
  channelListing,
  type Db,
  store,
  storeDomain,
  withStore,
} from '@commerce/db'
import { and, eq, inArray, sql } from 'drizzle-orm'
import { storefrontOriginFor } from '../domains/origin'
import { insertOutboxEvent } from '../outbox/write'
import { encryptSecret } from '../secrets'
import { buildChannelCatalog, type ChannelItem, itemHash } from './catalog'
import { type ChannelState, channelState, type SalesChannelId } from './client'
import { type ChannelDeps, channelsOf, loadConnection, readToken } from './connect'
import { googlePushItems, googleRefresh } from './google-merchant'
import { ChannelApiError, metaPushItems, openAiPushFeed } from './providers'
import { type ReconcileResult, reconcileDue, reconcileMetaCatalog } from './reconcile'
import { itemsDueForRefresh } from './refresh'
import { loadSalesChannelSettings, patchChannelStates } from './service'
import { googleRejectedItems, metaRejectedItems, type RejectedItem } from './verdicts'

/** One store's sync for one platform; the worker's sweep queues one per connection. */
export const CHANNEL_SYNC_QUEUE = '{channels}-sync'

export type ChannelSyncJob =
  | { storeId: string; provider: ChannelProvider }
  | { sweep: true }
  /** Ads results (meta-ads/sync.ts): one store's insights, or the daily sweep over every store. */
  | { storeId: string; metaAds: true }
  | { metaAdsSweep: true }

export type ChannelSyncQueue = {
  add(
    name: string,
    data: ChannelSyncJob,
    opts?: { jobId?: string; attempts?: number; removeOnComplete?: boolean; delay?: number },
  ): Promise<unknown>
}

/** How often every connected catalog is synced again. */
export const CHANNEL_SYNC_EVERY_MS = 6 * 60 * 60_000

/** `excluded.<column>` in an upsert: the value the insert tried to write. */
const sqlExcluded = (column: string) => sql.raw(`excluded.${column}`)

/** States a sync works for; paused, ended and requested channels are left alone. */
const SYNCING_FROM: readonly ChannelState['status'][] = [
  'first_sync',
  'connected',
  'syncing',
  'error',
]

export type ChannelSyncResult =
  | { state: 'skipped' }
  | { state: 'synced'; items: number; sent: number; removed: number; cleanedUp: number }
  | { state: 'failed'; message: string; reconnect: boolean }

function patchAll(
  channels: SalesChannelId[],
  states: Record<string, ChannelState>,
  fn: (s: ChannelState) => ChannelState,
) {
  return Object.fromEntries(channels.map((c) => [c, fn(states[c] as ChannelState)]))
}

/** One provider's sync for one store. */
export async function syncChannelProvider(
  db: Db,
  storeId: string,
  provider: ChannelProvider,
  deps: ChannelDeps,
  now: () => Date = () => new Date(),
): Promise<ChannelSyncResult> {
  // 1. What to send, and to whom, in one short read.
  const plan = await withStore(db, storeId, async (tx) => {
    const ctx = { tx, storeId }
    const [connection, settings] = await Promise.all([
      loadConnection(ctx, provider),
      loadSalesChannelSettings(ctx),
    ])
    if (!connection) return null
    const channels = channelsOf(provider).filter((c) =>
      SYNCING_FROM.includes(channelState(settings, c).status),
    )
    if (!channels.length) return null
    const states = Object.fromEntries(channels.map((c) => [c, channelState(settings, c)]))
    const origin = await storefrontOriginFor(tx, storeId, deps.storefrontUrl)
    const items = await buildChannelCatalog(tx, storeId, {
      origin,
      agents: provider === 'openai' ? settings.agents : undefined,
    })
    const listed = await tx
      .select({
        itemId: channelListing.itemId,
        hash: channelListing.hash,
        syncedAt: channelListing.syncedAt,
      })
      .from(channelListing)
      .where(and(eq(channelListing.storeId, storeId), eq(channelListing.provider, provider)))
    const [s] = await tx.select({ name: store.name }).from(store).where(eq(store.id, storeId))
    // Meta's daily reconcile deletes only items whose link is on one of these hosts.
    const hosts =
      provider === 'meta'
        ? (
            await tx
              .select({ hostname: storeDomain.hostname })
              .from(storeDomain)
              .where(eq(storeDomain.storeId, storeId))
          ).map((d) => d.hostname.toLowerCase())
        : []
    const startedAt = now().toISOString()
    await patchChannelStates(
      ctx,
      patchAll(channels, states, (st) => ({
        ...st,
        status: st.status === 'first_sync' ? 'first_sync' : 'syncing',
        sync: { ...st.sync, sent: 0, total: items.length, startedAt, message: null },
      })),
    )
    return {
      connection,
      channels,
      states,
      items,
      listed,
      origin,
      hosts,
      storeName: s?.name ?? '',
    }
  })
  if (!plan) return { state: 'skipped' }

  const { connection, channels, items } = plan
  const before = new Map(plan.listed.map((l) => [l.itemId, l.hash]))
  const hashes = new Map(items.map((i) => [i.id, itemHash(i)]))
  const edited: ChannelItem[] =
    provider === 'openai' ? items : items.filter((i) => before.get(i.id) !== hashes.get(i.id))
  // Google drops a product not sent again within 30 days: also re-send unchanged items whose
  // last send is 20+ days old (a few hundred per sync, oldest first; see refresh.ts).
  const stale =
    provider === 'google'
      ? new Set(
          itemsDueForRefresh(
            plan.listed,
            new Set(hashes.keys()),
            new Set(edited.map((i) => i.id)),
            now(),
          ),
        )
      : new Set<string>()
  const changed: ChannelItem[] = stale.size
    ? [...edited, ...items.filter((i) => stale.has(i.id))]
    : edited
  const removed = [...before.keys()].filter((id) => !hashes.has(id))

  // 2. Send, outside any transaction. Then ask what the platform refused; that check never
  // fails the sync (it reports on the previous batch while the platform still reviews this one).
  let verdict: { count: number; items: RejectedItem[] } | null = null
  let reconciled: ReconcileResult | null = null
  try {
    let token = readToken(connection.accessToken, deps.secret)
    if (provider === 'meta') {
      if (connection.expiresAt && connection.expiresAt <= now())
        throw new ChannelApiError('auth', 'Facebook access ran out. Connect again to keep syncing.')
      if (!deps.meta) throw new ChannelApiError('api', 'Facebook connections are not set up.')
      await metaPushItems(deps.fetch, deps.meta, token, connection.target ?? '', changed, removed)
      // Once a day: delete catalog items we no longer list but lost track of (see reconcile.ts).
      // Best effort like the verdicts: a failure leaves it due for the next sync.
      const marks = channels.map((c) => plan.states[c]?.sync.reconciledAt ?? null)
      const lastReconciled = marks.includes(null) ? null : ([...marks].sort()[0] ?? null)
      if (items.length && reconcileDue(lastReconciled, now()))
        reconciled = await reconcileMetaCatalog({
          fetch: deps.fetch,
          app: deps.meta,
          token,
          catalogId: connection.target ?? '',
          keep: new Set(hashes.keys()),
          hosts: new Set([...plan.hosts, new URL(plan.origin).hostname.toLowerCase()]),
        }).catch(() => null)
      verdict = await metaRejectedItems(
        deps.fetch,
        deps.meta,
        token,
        connection.target ?? '',
      ).catch(() => null)
    } else if (provider === 'google') {
      if (!deps.google) throw new ChannelApiError('api', 'Google connections are not set up.')
      if (!connection.expiresAt || connection.expiresAt.getTime() - now().getTime() < 60_000) {
        if (!connection.refreshToken) throw new ChannelApiError('auth', 'Google access ran out.')
        const fresh = await googleRefresh(
          deps.fetch,
          deps.google,
          readToken(connection.refreshToken, deps.secret),
        )
        token = fresh.accessToken
        await withStore(db, storeId, (tx) =>
          tx
            .update(channelConnection)
            .set({
              accessToken: encryptSecret(fresh.accessToken, deps.secret),
              expiresAt: fresh.expiresAt,
              updatedAt: now(),
            })
            .where(eq(channelConnection.id, connection.id)),
        )
      }
      await googlePushItems(
        deps.fetch,
        token,
        { accountId: connection.accountId ?? '', dataSource: connection.target ?? '' },
        changed,
        removed,
      )
      verdict = await googleRejectedItems(deps.fetch, token, connection.accountId ?? '').catch(
        () => null,
      )
    } else {
      await openAiPushFeed(
        deps.fetch,
        { endpoint: connection.target ?? '', apiKey: token },
        items,
        { name: plan.storeName, url: plan.origin },
      )
    }
  } catch (err) {
    const reconnect = err instanceof ChannelApiError && err.kind === 'auth'
    const message =
      err instanceof ChannelApiError
        ? err.message
        : 'The sync stopped unexpectedly. It will try again.'
    const at = now().toISOString()
    await withStore(db, storeId, async (tx) => {
      await patchChannelStates(
        { tx, storeId },
        patchAll(channels, plan.states, (st) => ({
          ...st,
          status: reconnect ? 'expired' : 'error',
          sync: { ...st.sync, lastTriedAt: at, message, ...(reconnect ? { endedAt: at } : {}) },
        })),
      )
      // For automations ("when a catalog sync fails, tell me on WhatsApp").
      await insertOutboxEvent(tx, storeId, 'channel.sync_failed', {
        platform: provider,
        platformStatus: reconnect ? 'expired' : 'error',
        message: message.slice(0, 300),
      })
    })
    if (!(err instanceof ChannelApiError)) throw err
    return { state: 'failed', message, reconnect }
  }

  // 3. Remember what the platform now holds, and say so.
  const at = now()
  await withStore(db, storeId, async (tx) => {
    if (removed.length)
      await tx
        .delete(channelListing)
        .where(
          and(
            eq(channelListing.storeId, storeId),
            eq(channelListing.provider, provider),
            inArray(channelListing.itemId, removed),
          ),
        )
    for (let i = 0; i < changed.length; i += 500) {
      const rows = changed.slice(i, i + 500).map((item) => ({
        storeId,
        provider,
        itemId: item.id,
        hash: hashes.get(item.id) as string,
        syncedAt: at,
      }))
      await tx
        .insert(channelListing)
        .values(rows)
        .onConflictDoUpdate({
          target: [channelListing.storeId, channelListing.provider, channelListing.itemId],
          set: { hash: sqlExcluded('hash'), syncedAt: at },
        })
    }
    await patchChannelStates(
      { tx, storeId },
      patchAll(channels, plan.states, (st) => ({
        ...st,
        status: 'connected',
        sync: {
          ...st.sync,
          sent: items.length,
          total: items.length,
          lastTriedAt: at.toISOString(),
          endedAt: null,
          message: null,
          ...(verdict ? { rejected: verdict.count, rejectedItems: verdict.items } : {}),
          ...(reconciled ? { reconciledAt: at.toISOString(), cleanedUp: reconciled.removed } : {}),
        },
      })),
    )
  })
  return {
    state: 'synced',
    items: items.length,
    sent: changed.length,
    removed: removed.length,
    cleanedUp: reconciled?.removed ?? 0,
  }
}
