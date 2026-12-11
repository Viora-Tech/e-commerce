/** SOURCE OF TRUTH: WhatsApp coexistence tests — WHAT: the WhatsApp Business app number's signup (no registration), the one-time contacts and history asks, and the echo, history and contact webhooks landing in Inbox / WHY: Meta allows each ask once within 24 hours, and its webhooks repeat */
import {
  createDb,
  inboxConversation,
  inboxMessage,
  platformAccount,
  store,
  storesWithWhatsappAppSyncDue,
  withStore,
} from '@commerce/db'
import { resetDb } from '@commerce/db/test'
import { eq } from 'drizzle-orm'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { encryptNotificationSettings } from '../notifications/settings'
import { linkPlatformAccount, loadPlatformAccount } from './accounts'
import { handleMetaWebhook, whatsappEventUpdate } from './meta-callbacks'
import {
  unsupportedMessageCount,
  whatsappContactsOf,
  whatsappEchoMessages,
  whatsappHistoryOf,
  whatsappMessageText,
} from './whatsapp-app-messages'
import {
  appSyncDue,
  appSyncNeeds,
  coexistenceDetail,
  runWhatsappAppSync,
  syncWhatsappAppData,
  WHATSAPP_APP_SYNC_MAX_ATTEMPTS,
} from './whatsapp-app-sync'
import { completeWhatsappSignup } from './whatsapp-signup'

const owner = createDb(process.env.DATABASE_URL_OWNER as string)
const db = createDb(process.env.DATABASE_URL as string)

beforeEach(async () => {
  await resetDb(owner)
})
afterAll(async () => {
  await owner.$client.end()
  await db.$client.end()
})

const APP_SECRET = 'app-secret-for-tests'
const SETTINGS_SECRET = 'test-secret-test-secret-test-secret'
const WABA = '100100'
const PHONE_ID = '200200'
const BUSINESS = '919800000000'
const CUSTOMER = '919876543210'

type Call = { url: string; method: string; body: string; headers: Record<string, string> }

/** A pretend Graph API: answers by URL part, records every call. */
function fakeFetch(answers: Record<string, unknown>) {
  const calls: Call[] = []
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input)
    calls.push({
      url,
      method: init?.method ?? 'GET',
      body: init?.body ? String(init.body) : '',
      headers: (init?.headers ?? {}) as Record<string, string>,
    })
    for (const [part, json] of Object.entries(answers)) {
      if (url.includes(part)) {
        const status = (json as { _status?: number })._status ?? 200
        return new Response(JSON.stringify(json), { status })
      }
    }
    return new Response(JSON.stringify({ error: { message: `unexpected ${url}` } }), {
      status: 500,
    })
  }) as typeof fetch
  return { fetchImpl, calls }
}

const echoChange = (id: string, body: string, timestamp = '1765400000') => ({
  field: 'smb_message_echoes',
  value: {
    messaging_product: 'whatsapp',
    metadata: { display_phone_number: BUSINESS, phone_number_id: PHONE_ID },
    contacts: [{ wa_id: CUSTOMER, profile: { name: 'Ravi' } }],
    message_echoes: [{ from: BUSINESS, to: CUSTOMER, id, timestamp, type: 'text', text: { body } }],
  },
})

const historyChange = (phase: number, progress: number) => ({
  field: 'history',
  value: {
    messaging_product: 'whatsapp',
    metadata: { display_phone_number: BUSINESS, phone_number_id: PHONE_ID },
    history: [
      {
        metadata: { phase, chunk_order: 1, progress },
        threads: [
          {
            id: CUSTOMER,
            messages: [
              {
                from: CUSTOMER,
                id: 'wamid.H1',
                timestamp: '1760000000',
                type: 'text',
                text: { body: 'Is the blue mouse in stock?' },
                history_context: { status: 'READ' },
              },
              {
                from: BUSINESS,
                to: CUSTOMER,
                id: 'wamid.H2',
                timestamp: '1760000100',
                type: 'image',
                image: { caption: 'Yes, here it is' },
                history_context: { status: 'DELIVERED' },
              },
            ],
          },
        ],
      },
    ],
  },
})

const declinedChange = {
  field: 'history',
  value: {
    messaging_product: 'whatsapp',
    history: [
      {
        errors: [
          {
            code: 2593109,
            title: 'History sync is turned off by the business',
            message: 'History sync is turned off by the business',
            error_data: { details: 'The business chose not to share chat history' },
          },
        ],
      },
    ],
  },
}

const contactsChange = {
  field: 'smb_app_state_sync',
  value: {
    messaging_product: 'whatsapp',
    state_sync: [
      {
        type: 'contact',
        contact: { full_name: 'Ravi Kumar', first_name: 'Ravi', phone_number: CUSTOMER },
        action: 'add',
        metadata: { timestamp: '1765400000' },
      },
      {
        type: 'contact',
        contact: { full_name: 'Gone', phone_number: '919000000000' },
        action: 'remove',
      },
    ],
  },
}

describe('coexistence webhooks: parsing', () => {
  it('reads an echo as the business’s message in the customer’s thread', () => {
    const [m] = whatsappEchoMessages(echoChange('wamid.E1', 'Your order ships today'))
    expect(m).toMatchObject({
      threadId: CUSTOMER,
      id: 'wamid.E1',
      sender: 'staff',
      body: 'Your order ships today',
      via: 'echo',
      contactName: 'Ravi',
    })
    expect(m?.at.toISOString()).toBe(new Date(1765400000 * 1000).toISOString())
    expect(whatsappEchoMessages({ field: 'messages', value: {} })).toEqual([])
  })

  it('reads history with each message’s side, a caption for media, and the progress', () => {
    const chunk = whatsappHistoryOf(historyChange(2, 100))
    expect(chunk).toMatchObject({ declined: false, phase: 2, progress: 100 })
    expect(chunk?.messages.map((m) => [m.id, m.sender, m.body])).toEqual([
      ['wamid.H1', 'shopper', 'Is the blue mouse in stock?'],
      ['wamid.H2', 'staff', 'Yes, here it is'],
    ])
    expect(whatsappHistoryOf({ field: 'smb_message_echoes', value: {} })).toBeNull()
  })

  it('knows when the business declined to share its history (2593109)', () => {
    expect(whatsappHistoryOf(declinedChange)).toMatchObject({ declined: true, messages: [] })
    expect(whatsappEventUpdate(declinedChange)).toEqual({ detail: { historySync: 'declined' } })
  })

  it('marks history done only on the last phase at 100%', () => {
    expect(whatsappEventUpdate(historyChange(1, 100))?.detail.historySync).toBe('importing')
    expect(whatsappEventUpdate(historyChange(2, 100))?.detail).toMatchObject({
      historySync: 'done',
      historyPhase: '2',
      historyProgress: '100',
    })
  })

  it('reads the app’s contacts and records that they arrived', () => {
    expect(whatsappContactsOf(contactsChange)).toEqual([
      { phone: CUSTOMER, name: 'Ravi Kumar', action: 'add' },
      { phone: '919000000000', name: 'Gone', action: 'remove' },
    ])
    expect(whatsappEventUpdate(contactsChange)).toEqual({ detail: { contactsSync: 'received' } })
  })

  it('counts 131060 unsupported messages without failing on them', () => {
    const change = {
      field: 'messages',
      value: {
        messages: [
          {
            from: CUSTOMER,
            id: 'wamid.U1',
            type: 'unsupported',
            errors: [{ code: 131060, title: 'Message type unknown' }],
          },
        ],
      },
    }
    expect(unsupportedMessageCount(change)).toBe(1)
    expect(whatsappEventUpdate(change)?.detail.lastUnsupportedAt).toBeTruthy()
    expect(whatsappMessageText({ type: 'unsupported' })).toBe('[Message not supported]')
    expect(whatsappMessageText({ type: 'sticker', sticker: {} })).toBe('[Sticker]')
  })
})

describe('coexistence signup', () => {
  const app = { appId: '111', appSecret: APP_SECRET, configId: '222' }

  it('skips registration and the PIN, and finds the number when the event named only the account', async () => {
    const { fetchImpl, calls } = fakeFetch({
      '/oauth/access_token': { access_token: 'business-token' },
      '/100100/subscribed_apps': { success: true },
      '/100100/phone_numbers': { data: [{ id: PHONE_ID }] },
      '/200200?': { display_phone_number: '+91 98000 00000', is_on_biz_app: true },
    })
    const r = await completeWhatsappSignup(fetchImpl, app, {
      code: 'code-from-the-popup',
      wabaId: WABA,
      businessApp: true,
    })
    expect(r).toMatchObject({
      phoneNumberId: PHONE_ID,
      pin: '',
      businessApp: true,
      onBizApp: true,
      registered: true,
      registerError: null,
    })
    expect(calls.some((c) => c.url.includes('/register'))).toBe(false)
    expect(calls.at(-1)?.url).toContain('is_on_biz_app')
  })
})

describe('coexistence sync asks', () => {
  const now = new Date('2026-12-11T10:00:00Z')

  it('owes contacts then history inside the 24 hours, and nothing after', () => {
    const detail = coexistenceDetail(now)
    expect(appSyncNeeds(detail)).toEqual(['smb_app_state_sync', 'history'])
    expect(appSyncDue(detail, now)).toBe(true)
    expect(appSyncDue(detail, new Date(now.getTime() + 24 * 3_600_000))).toBe(false)
    expect(appSyncDue({ ...detail, coexistence: 'no' }, now)).toBe(false)
    expect(
      appSyncDue({ ...detail, appSyncAttempts: String(WHATSAPP_APP_SYNC_MAX_ATTEMPTS) }, now),
    ).toBe(false)
  })

  it('asks for contacts, then history, once each, with the bearer token', async () => {
    const { fetchImpl, calls } = fakeFetch({
      '/200200/smb_app_data': { messaging_product: 'whatsapp', request_id: 'req-1' },
    })
    const patch = await runWhatsappAppSync(
      fetchImpl,
      {
        appSecret: APP_SECRET,
        token: 'tok',
        phoneNumberId: PHONE_ID,
        detail: coexistenceDetail(now),
      },
      now,
    )
    expect(calls.map((c) => JSON.parse(c.body))).toEqual([
      { messaging_product: 'whatsapp', sync_type: 'smb_app_state_sync' },
      { messaging_product: 'whatsapp', sync_type: 'history' },
    ])
    expect(calls[0]?.headers.authorization).toBe('Bearer tok')
    expect(calls[0]?.url).toContain('appsecret_proof=')
    expect(patch).toMatchObject({
      contactsSync: 'requested',
      historySync: 'requested',
      contactsRequestId: 'req-1',
      appSyncAttempts: '1',
      appSyncError: '',
    })
  })

  it('stops at the first refusal and keeps Meta’s words for the retry', async () => {
    const { fetchImpl, calls } = fakeFetch({
      '/smb_app_data': { _status: 403, error: { message: 'No advanced access', code: 10 } },
    })
    const patch = await runWhatsappAppSync(
      fetchImpl,
      {
        appSecret: APP_SECRET,
        token: 'tok',
        phoneNumberId: PHONE_ID,
        detail: coexistenceDetail(now),
      },
      now,
    )
    expect(calls).toHaveLength(1)
    expect(patch).toMatchObject({ contactsSync: 'failed', appSyncError: 'No advanced access (10)' })
    expect(patch.historySync).toBeUndefined()
  })

  it('only retries what failed: history after contacts went through', async () => {
    const { fetchImpl, calls } = fakeFetch({ '/smb_app_data': { request_id: 'req-2' } })
    await runWhatsappAppSync(
      fetchImpl,
      {
        appSecret: APP_SECRET,
        token: 'tok',
        phoneNumberId: PHONE_ID,
        detail: { ...coexistenceDetail(now), contactsSync: 'requested', historySync: 'failed' },
      },
      now,
    )
    expect(calls.map((c) => JSON.parse(c.body).sync_type)).toEqual(['history'])
  })
})

async function seedCoexistenceStore(detail: Record<string, string>) {
  const [s] = await owner
    .insert(store)
    .values({
      slug: 'asha',
      name: 'Asha',
      notifications: encryptNotificationSettings(
        {
          enabled: ['whatsapp'],
          providers: { whatsapp: { phoneNumberId: PHONE_ID, accessToken: 'saved-token' } },
        } as never,
        SETTINGS_SECRET,
      ),
    })
    .returning()
  const storeId = s?.id as string
  await withStore(db, storeId, (tx) =>
    linkPlatformAccount({ tx, storeId }, 'whatsapp', WABA, { phoneNumberId: PHONE_ID, ...detail }),
  )
  return storeId
}

describe('coexistence in the database', () => {
  it('saves echoes and history into one Inbox thread, once each', async () => {
    const storeId = await seedCoexistenceStore(coexistenceDetail())
    const payload = {
      object: 'whatsapp_business_account',
      entry: [
        { id: WABA, changes: [historyChange(2, 100), echoChange('wamid.E1', 'Shipped today')] },
      ],
    }
    await handleMetaWebhook(db, payload, new Date(), SETTINGS_SECRET)
    // Meta retries: nothing is stored twice.
    await handleMetaWebhook(db, payload, new Date(), SETTINGS_SECRET)

    const threads = await owner
      .select()
      .from(inboxConversation)
      .where(eq(inboxConversation.storeId, storeId))
    expect(threads).toHaveLength(1)
    expect(threads[0]).toMatchObject({
      channel: 'whatsapp',
      externalThreadId: CUSTOMER,
      contactName: 'Ravi',
      lastMessagePreview: 'Shipped today',
      lastSender: 'staff',
      unreadStaff: 0,
      unreadShopper: 0,
    })
    expect(threads[0]?.contactPhone).toBeTruthy()
    const messages = await owner
      .select()
      .from(inboxMessage)
      .where(eq(inboxMessage.storeId, storeId))
    expect(messages.map((m) => [m.externalId, m.sender]).sort()).toEqual([
      ['wamid.E1', 'staff'],
      ['wamid.H1', 'shopper'],
      ['wamid.H2', 'staff'],
    ])
    const account = await withStore(db, storeId, (tx) =>
      loadPlatformAccount({ tx, storeId }, 'whatsapp'),
    )
    expect(account?.detail.historySync).toBe('done')
  })

  it('an older history message never replaces a newer preview', async () => {
    const storeId = await seedCoexistenceStore(coexistenceDetail())
    const entry = (change: unknown) => ({
      object: 'whatsapp_business_account',
      entry: [{ id: WABA, changes: [change as never] }],
    })
    await handleMetaWebhook(db, entry(echoChange('wamid.E1', 'Newest')), new Date())
    await handleMetaWebhook(db, entry(historyChange(0, 50)), new Date())
    const [thread] = await owner
      .select()
      .from(inboxConversation)
      .where(eq(inboxConversation.storeId, storeId))
    expect(thread?.lastMessagePreview).toBe('Newest')
    expect(thread?.status).toBe('open')
  })

  it('names threads from the app’s contacts and records the contacts arrived', async () => {
    const storeId = await seedCoexistenceStore(coexistenceDetail())
    await handleMetaWebhook(
      db,
      {
        object: 'whatsapp_business_account',
        entry: [{ id: WABA, changes: [historyChange(0, 10)] }],
      },
      new Date(),
    )
    await handleMetaWebhook(
      db,
      { object: 'whatsapp_business_account', entry: [{ id: WABA, changes: [contactsChange] }] },
      new Date(),
    )
    const [thread] = await owner
      .select()
      .from(inboxConversation)
      .where(eq(inboxConversation.storeId, storeId))
    expect(thread?.contactName).toBe('Ravi Kumar')
    const [account] = await owner
      .select()
      .from(platformAccount)
      .where(eq(platformAccount.storeId, storeId))
    expect(account?.detail.contactsSync).toBe('received')
  })

  it('the retry finds the store, asks with the saved token, and lets it go once done', async () => {
    const storeId = await seedCoexistenceStore({
      ...coexistenceDetail(),
      contactsSync: 'requested',
      historySync: 'failed',
    })
    expect(await storesWithWhatsappAppSyncDue(db)).toEqual([storeId])
    const { fetchImpl, calls } = fakeFetch({ '/smb_app_data': { request_id: 'req-9' } })
    const r = await withStore(db, storeId, (tx) =>
      syncWhatsappAppData(tx, storeId, {
        fetchImpl,
        appSecret: APP_SECRET,
        settingsSecret: SETTINGS_SECRET,
      }),
    )
    expect(r).toBe('synced')
    expect(calls).toHaveLength(1)
    expect(calls[0]?.headers.authorization).toBe('Bearer saved-token')
    expect(await storesWithWhatsappAppSyncDue(db)).toEqual([])
  })

  it('leaves a number that is not on the app alone', async () => {
    const storeId = await seedCoexistenceStore({})
    expect(await storesWithWhatsappAppSyncDue(db)).toEqual([])
    const { fetchImpl, calls } = fakeFetch({})
    const r = await withStore(db, storeId, (tx) =>
      syncWhatsappAppData(tx, storeId, {
        fetchImpl,
        appSecret: APP_SECRET,
        settingsSecret: SETTINGS_SECRET,
      }),
    )
    expect(r).toBe('skipped')
    expect(calls).toHaveLength(0)
  })
})
