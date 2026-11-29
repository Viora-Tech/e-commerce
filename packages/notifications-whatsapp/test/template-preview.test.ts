import { sampleTemplateDataByTemplate } from '@commerce/notifications'
import { describe, expect, it } from 'vitest'
import { whatsappPreview } from '../src/template-preview'
import { whatsappTemplateSpec } from '../src/template-specs'
import { buildPayload, WhatsappChannel } from '../src/whatsapp'

const config = {
  phoneNumberId: '1234567890',
  accessToken: 'offline-token',
  templateLanguage: 'en',
  useTextMessages: false,
}

const payUrl = 'https://www.waimers.in/checkout/thank-you/D97?t=signed-token'
const draft = {
  ...sampleTemplateDataByTemplate.draft_invoice,
  storeName: 'Waimers',
  customerName: 'Asha',
  draftNumber: 97,
  totalLabel: '₹9,999',
  actionUrl: payUrl,
  reminder: true,
  custom: { message: 'Your keyboard is reserved for you.' },
}

const message = { to: { phone: '9876543210' }, template: 'draft_invoice' as const, data: draft }

describe('whatsappPreview', () => {
  it('shows the approved template body with the same variables the send fills', () => {
    const p = whatsappPreview(message, false)
    const spec = whatsappTemplateSpec('draft_invoice', 'Waimers')
    const payload = buildPayload(config, message, '919876543210') as {
      template: { components: { parameters: { text: string }[] }[] }
    }
    const sent = payload.template.components[0]?.parameters.map((x) => x.text) ?? []
    const filled = spec.body.replace(/\{\{(\d+)\}\}/g, (_m, n) => sent[Number(n) - 1] ?? '')
    expect(p.text).toBe(filled)
    expect(p.text).toContain('Hi Asha')
    expect(p.text).toContain('#D97')
    expect(p.text).toContain(payUrl)
    expect(p.text).not.toMatch(/\{\{\d+\}\}/)
  })

  it('never shows the note on a template that has no variable for it', () => {
    const p = whatsappPreview(message, false)
    expect(p.carriesNote).toBe(false)
    expect(p.text).not.toContain('reserved for you')
  })

  it('test mode sends plain text, note on top', () => {
    const p = whatsappPreview(message, true)
    expect(p.carriesNote).toBe(true)
    expect(p.text.startsWith('Your keyboard is reserved for you.\n\n')).toBe(true)
  })

  it('is what the channel previews', () => {
    const channel = new WhatsappChannel(config)
    expect(channel.preview(message)).toEqual(whatsappPreview(message, false))
  })
})
