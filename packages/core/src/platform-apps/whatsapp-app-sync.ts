/** SOURCE OF TRUTH: WhatsApp coexistence sync — WHAT: the one-time contacts and chat history requests (`POST /{phone}/smb_app_data`) for a number that stays on the WhatsApp Business app, asked straight after Embedded Signup and retried by the worker inside the 24-hour window, with their state on the store's WhatsApp account / WHY: Meta only shares the app's contacts and up to 6 months of chats when asked within 24 hours of onboarding, and each ask works once */
/**
 * Meta's coexistence guide
 * (developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/onboarding-business-app-users):
 * within 24 hours of onboarding, call `smb_app_data` with `sync_type: smb_app_state_sync`
 * (contacts) and then `history` (messages), once each. Meta answers with a `request_id`; the
 * data itself arrives later as `smb_app_state_sync` and `history` webhooks
 * (`whatsapp-app-messages.ts`).
 *
 * State, on `platform_account.detail` (strings, like every other detail key):
 * - `coexistence`: `yes` for a number onboarded from the WhatsApp Business app.
 * - `appSyncSince`: when onboarding finished (ISO); the 24-hour window starts there.
 * - `contactsSync`: `pending` → `requested` (then `received` once the webhook comes) or `failed`.
 * - `historySync`: `pending` → `requested` → `importing` → `done`, or `declined` (the business
 *   chose not to share, error 2593109), `failed`.
 * - `appSyncAttempts`, `appSyncError`, `contactsRequestId`, `historyRequestId`.
 * After `WHATSAPP_APP_SYNC_MAX_ATTEMPTS` failed rounds a step becomes `gave_up`.
 */
import { createHmac } from 'node:crypto'
import {
  type Db,
  platformAccount,
  type StoreTx,
  store,
  storesWithWhatsappAppSyncDue,
  withStore,
} from '@commerce/db'
import { testBaseUrl } from '@commerce/payments'
import { and, eq } from 'drizzle-orm'
import { decryptNotificationSettings, parseNotificationSettings } from '../notifications/settings'
import { META_GRAPH_VERSION } from '../sales-channels/providers'

/** graph.facebook.com, or `META_GRAPH_BASE_URL` in tests (loopback only in production), as signup. */
const graph = () =>
  `${testBaseUrl('META_GRAPH_BASE_URL') ?? 'https://graph.facebook.com'}/${META_GRAPH_VERSION}`

const WHATSAPP_APP_SYNC_WINDOW_MS = 24 * 60 * 60_000
export const WHATSAPP_APP_SYNC_MAX_ATTEMPTS = 6
/** How often the worker retries a failed ask while the window is open. */
export const WHATSAPP_APP_SYNC_EVERY_MS = 10 * 60_000

export type SmbSyncType = 'smb_app_state_sync' | 'history'

type Detail = Record<string, string>

const RETRY = new Set(['pending', 'failed'])

/** The detail keys a fresh coexistence onboarding starts with. */
export function coexistenceDetail(now = new Date()): Detail {
  return {
    coexistence: 'yes',
    appSyncSince: now.toISOString(),
    contactsSync: 'pending',
    historySync: 'pending',
    appSyncAttempts: '0',
  }
}

/** Which asks are still owed, contacts first (Meta's order). */
export function appSyncNeeds(detail: Detail): SmbSyncType[] {
  const needs: SmbSyncType[] = []
  if (RETRY.has(detail.contactsSync ?? '')) needs.push('smb_app_state_sync')
  if (RETRY.has(detail.historySync ?? '')) needs.push('history')
  return needs
}

/** True while a coexistence account still owes an ask and the 24-hour window is open. */
export function appSyncDue(detail: Detail, now = new Date()): boolean {
  if (detail.coexistence !== 'yes' || appSyncNeeds(detail).length === 0) return false
  const since = Date.parse(detail.appSyncSince ?? '')
  if (!Number.isFinite(since) || now.getTime() - since >= WHATSAPP_APP_SYNC_WINDOW_MS) return false
  return Number(detail.appSyncAttempts ?? 0) < WHATSAPP_APP_SYNC_MAX_ATTEMPTS
}

/** One `smb_app_data` ask; answers Meta's `request_id`, or throws with Meta's words. */
async function requestSmbAppData(
  fetchImpl: typeof fetch,
  input: { appSecret: string; token: string; phoneNumberId: string; syncType: SmbSyncType },
): Promise<string> {
  const proof = createHmac('sha256', input.appSecret).update(input.token).digest('hex')
  let res: Response
  try {
    res = await fetchImpl(
      `${graph()}/${encodeURIComponent(input.phoneNumberId)}/smb_app_data?appsecret_proof=${proof}`,
      {
        method: 'POST',
        headers: { authorization: `Bearer ${input.token}`, 'content-type': 'application/json' },
        body: JSON.stringify({ messaging_product: 'whatsapp', sync_type: input.syncType }),
        signal: AbortSignal.timeout(30_000),
      },
    )
  } catch {
    throw new Error('Could not reach Meta.')
  }
  const body = (await res.json().catch(() => ({}))) as {
    request_id?: string
    error?: { message?: string; code?: number }
  }
  if (!res.ok) {
    const code = body.error?.code ? ` (${body.error.code})` : ''
    throw new Error(`${body.error?.message?.slice(0, 200) ?? 'Meta refused the request.'}${code}`)
  }
  return typeof body.request_id === 'string' ? body.request_id.slice(0, 100) : ''
}

/**
 * One round of asks for what is still owed. Stops at the first failure (history follows
 * contacts). Answers the detail keys to merge; never throws.
 */
export async function runWhatsappAppSync(
  fetchImpl: typeof fetch,
  input: { appSecret: string; token: string; phoneNumberId: string; detail: Detail },
  now = new Date(),
): Promise<Detail> {
  const attempts = Number(input.detail.appSyncAttempts ?? 0) + 1
  const patch: Detail = { appSyncAttempts: String(attempts), appSyncAt: now.toISOString() }
  for (const syncType of appSyncNeeds(input.detail)) {
    const key = syncType === 'history' ? 'historySync' : 'contactsSync'
    const idKey = syncType === 'history' ? 'historyRequestId' : 'contactsRequestId'
    try {
      const requestId = await requestSmbAppData(fetchImpl, { ...input, syncType })
      patch[key] = 'requested'
      if (requestId) patch[idKey] = requestId
    } catch (err) {
      patch[key] = attempts >= WHATSAPP_APP_SYNC_MAX_ATTEMPTS ? 'gave_up' : 'failed'
      patch.appSyncError = (err instanceof Error ? err.message : 'Meta refused the request.').slice(
        0,
        200,
      )
      break
    }
  }
  if (!patch.appSyncError) patch.appSyncError = ''
  return patch
}

/** The WhatsApp business token saved in the store's notification settings (decrypted). */
async function savedToken(
  tx: StoreTx,
  storeId: string,
  secret: string,
  previousSecrets: string[],
): Promise<string | null> {
  const [row] = await tx
    .select({ notifications: store.notifications })
    .from(store)
    .where(eq(store.id, storeId))
  const settings = decryptNotificationSettings(
    parseNotificationSettings(row?.notifications),
    secret,
    previousSecrets,
  )
  const token = (settings.providers.whatsapp as Record<string, string> | undefined)?.accessToken
  return token?.trim() || null
}

export type WhatsappAppSyncOptions = {
  fetchImpl: typeof fetch
  appSecret: string
  settingsSecret: string
  previousSecrets?: string[]
  /** The token in hand (straight after signup); otherwise the saved one is read. */
  token?: string
  now?: Date
}

/**
 * Runs the owed asks for this store's WhatsApp account and saves the outcome on it. Answers
 * `skipped` when nothing is owed (not coexistence, done, or the window closed).
 */
export async function syncWhatsappAppData(
  tx: StoreTx,
  storeId: string,
  opts: WhatsappAppSyncOptions,
): Promise<'synced' | 'failed' | 'skipped'> {
  const now = opts.now ?? new Date()
  const [row] = await tx
    .select()
    .from(platformAccount)
    .where(and(eq(platformAccount.storeId, storeId), eq(platformAccount.platform, 'whatsapp')))
  if (!row || !appSyncDue(row.detail, now)) return 'skipped'
  const phoneNumberId = row.detail.phoneNumberId ?? ''
  const token =
    opts.token ?? (await savedToken(tx, storeId, opts.settingsSecret, opts.previousSecrets ?? []))
  const patch: Detail =
    token && phoneNumberId
      ? await runWhatsappAppSync(
          opts.fetchImpl,
          { appSecret: opts.appSecret, token, phoneNumberId, detail: row.detail },
          now,
        )
      : {
          appSyncAttempts: String(Number(row.detail.appSyncAttempts ?? 0) + 1),
          appSyncError: 'The WhatsApp access token or number is missing. Connect again.',
        }
  await tx
    .update(platformAccount)
    .set({ detail: { ...row.detail, ...patch }, updatedAt: now })
    .where(eq(platformAccount.id, row.id))
  return patch.appSyncError ? 'failed' : 'synced'
}

/** The worker's retry: every store still owing an ask inside its window. */
export async function sweepWhatsappAppSync(
  db: Db,
  opts: Omit<WhatsappAppSyncOptions, 'token'>,
): Promise<{ synced: number; failed: number }> {
  let synced = 0
  let failed = 0
  for (const storeId of await storesWithWhatsappAppSyncDue(db)) {
    const r = await withStore(db, storeId, (tx) => syncWhatsappAppData(tx, storeId, opts)).catch(
      () => 'failed' as const,
    )
    if (r === 'synced') synced++
    if (r === 'failed') failed++
  }
  return { synced, failed }
}
