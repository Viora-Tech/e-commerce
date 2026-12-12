/** Inbox after the 24-hour window: an approved template sent by name, and only approved ones listed. */
import { describe, expect, it } from 'vitest'
import { approvedTemplates, GRAPH_API, WhatsappChannel } from '../src/whatsapp'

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

describe('WhatsApp template from Inbox', () => {
  it('posts the template with its body values and answers the wamid', async () => {
    const calls: Call[] = []
    const channel = new WhatsappChannel(
      config,
      fakeFetch(calls, { status: 200, body: { messages: [{ id: 'wamid.T1' }] } }),
    )
    const r = await channel.sendTemplate({
      to: '919876543210',
      template: { name: 'follow_up', language: 'en_US', variables: ['Asha', '#1042'] },
    })
    expect(r).toEqual({ ok: true, providerRef: 'wamid.T1' })
    expect(calls[0]?.url).toBe(`${GRAPH_API}/1234567890/messages`)
    expect(JSON.parse(String(calls[0]?.init.body))).toEqual({
      messaging_product: 'whatsapp',
      to: '919876543210',
      type: 'template',
      template: {
        name: 'follow_up',
        language: { code: 'en_US' },
        components: [
          {
            type: 'body',
            parameters: [
              { type: 'text', text: 'Asha' },
              { type: 'text', text: '#1042' },
            ],
          },
        ],
      },
    })
  })

  it("a refused template is a failure in Meta's words", async () => {
    const channel = new WhatsappChannel(
      config,
      fakeFetch([], {
        status: 400,
        body: { error: { message: 'Template name does not exist', code: 132001 } },
      }),
    )
    const r = await channel.sendTemplate({
      to: '919876543210',
      template: { name: 'missing', language: 'en', variables: [] },
    })
    expect(r).toMatchObject({ ok: false, code: 132001, retryable: false })
  })

  it('no phone is refused without calling Meta', async () => {
    const calls: Call[] = []
    const channel = new WhatsappChannel(config, fakeFetch(calls, { status: 200, body: {} }))
    const r = await channel.sendTemplate({
      to: '',
      template: { name: 'x', language: 'en', variables: [] },
    })
    expect(r.ok).toBe(false)
    expect(calls).toHaveLength(0)
  })

  it('the picker lists approved templates only', () => {
    const list = approvedTemplates([
      {
        name: 'follow_up',
        language: 'en',
        status: 'APPROVED',
        category: 'UTILITY',
        components: [{ type: 'BODY', text: 'Hi {{1}}, about order {{2}}' }],
      },
      { name: 'waiting', language: 'en', status: 'PENDING', components: [] },
      { name: 'no', language: 'en', status: 'REJECTED', components: [] },
      { name: 'paused', language: 'en', status: 'PAUSED', components: [] },
    ])
    expect(list.map((t) => t.name)).toEqual(['follow_up'])
    expect(list[0]?.variableCount).toBe(2)
  })
})
