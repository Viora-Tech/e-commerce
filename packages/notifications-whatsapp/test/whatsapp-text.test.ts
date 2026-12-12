/** Inbox replies: the free-form text payload, Meta's message id, and which Graph errors are worth a retry. */
import { describe, expect, it } from 'vitest'
import { buildTextPayload, GRAPH_API, graphRetryable, WhatsappChannel } from '../src/whatsapp'

const config = {
  phoneNumberId: '1234567890',
  accessToken: 'offline-token',
  templateLanguage: 'en',
  useTextMessages: false,
}

type Call = { url: string; init: RequestInit }
const fakeFetch =
  (calls: Call[], reply: { status: number; body: unknown }) =>
  async (url: string, init: RequestInit) => {
    calls.push({ url, init })
    return new Response(JSON.stringify(reply.body), { status: reply.status })
  }

const graphError = (code: number, message: string) => ({ error: { message, code } })

describe('WhatsApp free-form text (Inbox replies)', () => {
  it('builds the Cloud API text payload', () => {
    expect(buildTextPayload('919876543210', 'Hi there')).toEqual({
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to: '919876543210',
      type: 'text',
      text: { preview_url: true, body: 'Hi there' },
    })
  })

  it('posts to the store number and answers the wamid', async () => {
    const calls: Call[] = []
    const channel = new WhatsappChannel(
      config,
      fakeFetch(calls, { status: 200, body: { messages: [{ id: 'wamid.ABC' }] } }),
    )
    const r = await channel.sendText({ to: '919876543210', body: 'Your order ships today' })
    expect(r).toEqual({ ok: true, providerRef: 'wamid.ABC' })
    expect(calls[0]?.url).toBe(`${GRAPH_API}/1234567890/messages`)
    expect(calls[0]?.init.headers).toMatchObject({ authorization: 'Bearer offline-token' })
    expect(JSON.parse(String(calls[0]?.init.body))).toEqual(
      buildTextPayload('919876543210', 'Your order ships today'),
    )
  })

  it('sends a wa_id from abroad as it is (no Indian prefix)', async () => {
    const calls: Call[] = []
    const channel = new WhatsappChannel(
      config,
      fakeFetch(calls, { status: 200, body: { messages: [{ id: 'wamid.X' }] } }),
    )
    await channel.sendText({ to: '447700900123', body: 'Hello' })
    expect(JSON.parse(String(calls[0]?.init.body)).to).toBe('447700900123')
  })

  it('a closed 24-hour window is a final failure with its code', async () => {
    const channel = new WhatsappChannel(
      config,
      fakeFetch([], { status: 400, body: graphError(131047, 'Re-engagement message') }),
    )
    expect(await channel.sendText({ to: '919876543210', body: 'Hi' })).toEqual({
      ok: false,
      error: 'Re-engagement message',
      code: 131047,
      status: 400,
      retryable: false,
    })
  })

  it('a rate limit or a Meta outage is retryable', async () => {
    const limited = new WhatsappChannel(
      config,
      fakeFetch([], { status: 400, body: graphError(130429, 'Rate limit hit') }),
    )
    expect(await limited.sendText({ to: '919876543210', body: 'Hi' })).toMatchObject({
      ok: false,
      code: 130429,
      retryable: true,
    })
    const down = new WhatsappChannel(config, fakeFetch([], { status: 503, body: {} }))
    expect(await down.sendText({ to: '919876543210', body: 'Hi' })).toMatchObject({
      ok: false,
      error: 'HTTP 503',
      code: null,
      status: 503,
      retryable: true,
    })
  })

  it('no answer at all (network, timeout) is retryable', async () => {
    const channel = new WhatsappChannel(config, async () => {
      throw new Error('fetch failed')
    })
    expect(await channel.sendText({ to: '919876543210', body: 'Hi' })).toEqual({
      ok: false,
      error: 'fetch failed',
      code: null,
      status: null,
      retryable: true,
    })
  })

  it('classifies Graph errors', () => {
    expect(graphRetryable(429, null)).toBe(true)
    expect(graphRetryable(500, null)).toBe(true)
    expect(graphRetryable(400, 4)).toBe(true)
    expect(graphRetryable(400, 80007)).toBe(true)
    expect(graphRetryable(400, 131056)).toBe(true)
    expect(graphRetryable(400, 131026)).toBe(false)
    expect(graphRetryable(401, 190)).toBe(false)
    expect(graphRetryable(null, null)).toBe(true)
  })

  it('order notifications keep their old failure shape', async () => {
    const channel = new WhatsappChannel(
      config,
      fakeFetch([], { status: 400, body: graphError(132001, 'Template does not exist') }),
    )
    const r = await channel.sendMarketing({
      kind: 'whatsapp_template',
      to: { phone: '9876543210' },
      template: { name: 'promo', language: 'en', variables: [] },
    })
    expect(r).toEqual({ ok: false, error: 'Template does not exist' })
  })
})
