/** SOURCE OF TRUTH: Inbox replies on WhatsApp tests — WHAT: the 24-hour window rule and the server's refusal, which channel sends, what a send's answer means (sent with its wamid, retried, failed with Meta's code), the run through a faked seam (nothing pending, not connected, retries only while tries are left) and the queued job's id and retry policy / WHY: a reply must reach the customer once, and Meta must never get a free-form message outside its window. No database: the seam is faked. */
import type { NotificationChannel } from '@commerce/notifications'
import { describe, expect, it } from 'vitest'
import { assertWhatsappSendable } from './conversations-send'
import {
  enqueueInboxWhatsappSend,
  INBOX_WHATSAPP_ATTEMPTS,
  type InboxWhatsappIo,
  type InboxWhatsappJob,
  sendInboxWhatsappReply,
  WHATSAPP_NOT_CONNECTED,
  type WhatsappSendOutcome,
  type WhatsappTextResult,
  whatsappSendOutcome,
  whatsappTextChannel,
} from './whatsapp-send'
import {
  sendsToWhatsapp,
  WHATSAPP_REPLY_WINDOW_MS,
  WHATSAPP_TEXT_ONLY,
  WHATSAPP_WINDOW_CLOSED,
  whatsappReplyOpen,
  whatsappSendErrorOf,
} from './whatsapp-window'

const now = new Date('2026-12-11T10:00:00Z')
const later = (ms: number) => new Date(now.getTime() + ms)
const job: InboxWhatsappJob = { storeId: 's1', messageId: 'm1' }
const first = { attemptsMade: 0, attempts: INBOX_WHATSAPP_ATTEMPTS }
const last = { attemptsMade: INBOX_WHATSAPP_ATTEMPTS - 1, attempts: INBOX_WHATSAPP_ATTEMPTS }

describe('the 24-hour reply window', () => {
  it('is open until session_expires_at, closed after it or without a customer message', () => {
    const wa = (at: Date | string | null) => ({ channel: 'whatsapp', sessionExpiresAt: at })
    expect(whatsappReplyOpen(wa(later(60_000)), now)).toBe(true)
    expect(whatsappReplyOpen(wa(later(60_000).toISOString()), now)).toBe(true)
    expect(whatsappReplyOpen(wa(now), now)).toBe(false)
    expect(whatsappReplyOpen(wa(later(-1)), now)).toBe(false)
    expect(whatsappReplyOpen(wa(null), now)).toBe(false)
    expect(whatsappReplyOpen({ channel: 'web', sessionExpiresAt: null }, now)).toBe(true)
    expect(WHATSAPP_REPLY_WINDOW_MS).toBe(24 * 60 * 60 * 1000)
  })

  it('only non-note messages in WhatsApp threads go to WhatsApp', () => {
    expect(sendsToWhatsapp('whatsapp', 'text')).toBe(true)
    expect(sendsToWhatsapp('whatsapp', 'note')).toBe(false)
    expect(sendsToWhatsapp('web', 'text')).toBe(false)
  })

  it('the server refuses a reply outside the window, and cards or images on WhatsApp', () => {
    const closed = { channel: 'whatsapp' as const, sessionExpiresAt: later(-1) }
    const open = { channel: 'whatsapp' as const, sessionExpiresAt: later(1000) }
    expect(() => assertWhatsappSendable(closed, 'text', 's1', now)).toThrow(WHATSAPP_WINDOW_CLOSED)
    expect(() =>
      assertWhatsappSendable({ ...closed, sessionExpiresAt: null }, 'text', 's1', now),
    ).toThrow(WHATSAPP_WINDOW_CLOSED)
    expect(() => assertWhatsappSendable(open, 'image', 's1', now)).toThrow(WHATSAPP_TEXT_ONLY)
    expect(() => assertWhatsappSendable(open, 'product', 's1', now)).toThrow(WHATSAPP_TEXT_ONLY)
    // Notes stay inside, open or closed; storefront chats have no window.
    expect(() => assertWhatsappSendable(closed, 'note', 's1', now)).not.toThrow()
    expect(() => assertWhatsappSendable(open, 'text', 's1', now)).not.toThrow()
    expect(() =>
      assertWhatsappSendable({ channel: 'web', sessionExpiresAt: null }, 'image', 's1', now),
    ).not.toThrow()
  })

  it('the refusal carries its own code for the API', () => {
    let code = ''
    try {
      assertWhatsappSendable({ channel: 'whatsapp', sessionExpiresAt: null }, 'text', 's1', now)
    } catch (err) {
      code = (err as { code: string }).code
    }
    expect(code).toBe('INBOX_WHATSAPP_WINDOW_CLOSED')
  })
})

describe('what a send answer means', () => {
  const fail = (over: Partial<Extract<WhatsappTextResult, { ok: false }>>): WhatsappTextResult => ({
    ok: false,
    error: 'boom',
    code: null,
    status: 400,
    retryable: false,
    ...over,
  })

  it('saves the wamid', () => {
    expect(whatsappSendOutcome({ ok: true, providerRef: 'wamid.1' }, first)).toEqual({
      kind: 'sent',
      externalId: 'wamid.1',
    })
  })

  it('retries a retryable error while tries are left, then fails it', () => {
    const limited = fail({ code: 130429, error: 'Rate limit hit', retryable: true })
    expect(whatsappSendOutcome(limited, first)).toEqual({ kind: 'retry', error: 'Rate limit hit' })
    expect(
      whatsappSendOutcome(limited, { attemptsMade: 2, attempts: INBOX_WHATSAPP_ATTEMPTS }).kind,
    ).toBe('retry')
    expect(whatsappSendOutcome(limited, last)).toEqual({
      kind: 'failed',
      code: 130429,
      message: 'Rate limit hit',
    })
  })

  it('never retries a message Meta refused for what it is', () => {
    expect(whatsappSendOutcome(fail({ code: 131026, error: 'Undeliverable' }), first)).toEqual({
      kind: 'failed',
      code: 131026,
      message: 'Undeliverable',
    })
  })

  it("explains Meta's closed-window error in Inbox's words", () => {
    expect(
      whatsappSendOutcome(fail({ code: 131047, error: 'Re-engagement message' }), first),
    ).toEqual({ kind: 'failed', code: 131047, message: WHATSAPP_WINDOW_CLOSED })
  })
})

describe('which channel sends', () => {
  const ch = (over: Record<string, unknown>) =>
    ({ id: 'x', label: 'x', requires: 'phone', send: async () => ({ ok: true }), ...over }) as never
  it('picks the WhatsApp channel that sends text, never SMS or email', () => {
    const sendText = async () => ({ ok: true as const, providerRef: 'w' })
    const sms = ch({ medium: 'sms', sendText })
    const email = ch({ requires: 'email', sendText })
    const wa = ch({ id: 'whatsapp', medium: 'whatsapp', sendText })
    expect(whatsappTextChannel([sms, email, wa] as NotificationChannel[])).toBe(wa)
    expect(whatsappTextChannel([ch({ id: 'whatsapp' })] as NotificationChannel[])).toBeNull()
  })
})

describe('one send job', () => {
  function fakeIo(opts: {
    load?: Awaited<ReturnType<InboxWhatsappIo['load']>>
    result?: WhatsappTextResult
    connected?: boolean
  }) {
    const sent: { to: string; body: string }[] = []
    const saved: WhatsappSendOutcome[] = []
    const io: InboxWhatsappIo = {
      load: async () => opts.load ?? { conversationId: 'c1', to: '919876543210', body: 'Hi' },
      channel: async () =>
        opts.connected === false
          ? null
          : {
              sendText: async (input) => {
                sent.push(input)
                return opts.result ?? { ok: true, providerRef: 'wamid.9' }
              },
            },
      save: async (_job, outcome) => {
        saved.push(outcome)
        return [
          {
            channel: 'inbox:store:s1',
            event: { type: 'typing', conversationId: 'c1', sender: 'staff' },
          },
        ]
      },
    }
    return { io, sent, saved }
  }

  it("sends the reply to the thread's wa_id and saves the wamid", async () => {
    const { io, sent, saved } = fakeIo({})
    const r = await sendInboxWhatsappReply(io, job, first)
    expect(sent).toEqual([{ to: '919876543210', body: 'Hi' }])
    expect(saved).toEqual([{ kind: 'sent', externalId: 'wamid.9' }])
    expect(r.done).toBe('sent')
  })

  it('sends nothing for a reply already sent or not pending', async () => {
    const { io, sent, saved } = fakeIo({ load: 'already_sent' })
    expect(await sendInboxWhatsappReply(io, job, first)).toEqual({
      done: 'skipped',
      why: 'already_sent',
    })
    expect(sent).toEqual([])
    expect(saved).toEqual([])
  })

  it('fails at once when WhatsApp is not connected', async () => {
    const { io, saved } = fakeIo({ connected: false })
    expect((await sendInboxWhatsappReply(io, job, first)).done).toBe('failed')
    expect(saved).toEqual([{ kind: 'failed', code: null, message: WHATSAPP_NOT_CONNECTED }])
  })

  it('a retryable error saves nothing and asks for a retry; the last try saves failed', async () => {
    const result: WhatsappTextResult = {
      ok: false,
      error: 'HTTP 503',
      code: null,
      status: 503,
      retryable: true,
    }
    const one = fakeIo({ result })
    expect(await sendInboxWhatsappReply(one.io, job, first)).toEqual({
      done: 'retry',
      error: 'HTTP 503',
    })
    expect(one.saved).toEqual([])
    const end = fakeIo({ result })
    expect((await sendInboxWhatsappReply(end.io, job, last)).done).toBe('failed')
    expect(end.saved).toEqual([{ kind: 'failed', code: null, message: 'HTTP 503' }])
  })
})

describe('the queued job', () => {
  it('is keyed by the message and retried with backoff', async () => {
    const added: unknown[][] = []
    await enqueueInboxWhatsappSend({ add: async (...a) => added.push(a) }, job)
    expect(added).toEqual([
      [
        'send',
        job,
        {
          jobId: 'inbox-wa-m1',
          attempts: INBOX_WHATSAPP_ATTEMPTS,
          backoff: { type: 'exponential', delay: 5000 },
          removeOnComplete: 1000,
          removeOnFail: 1000,
        },
      ],
    ])
  })
})

describe('the saved send error', () => {
  it('reads payload.whatsappError', () => {
    expect(whatsappSendErrorOf({ whatsappError: { code: 131047, message: 'x' } })).toEqual({
      code: 131047,
      message: 'x',
    })
    expect(whatsappSendErrorOf({ url: 'a' })).toBeNull()
    expect(whatsappSendErrorOf(null)).toBeNull()
  })
})
