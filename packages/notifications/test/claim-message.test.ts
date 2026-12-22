import { describe, expect, it } from 'vitest'
import { renderEmail, sampleTemplateDataByTemplate, TEMPLATE_IDS } from '../src'
import { composeEmail } from '../src/templates/compose'

const sample = sampleTemplateDataByTemplate.claim_message

describe('claim_message (a warranty claim thread message)', () => {
  it('is a registered template', () => {
    expect(TEMPLATE_IDS).toContain('claim_message')
  })

  it('shows the shop message as an accent quote and one button to the claim page', () => {
    const c = composeEmail('claim_message', sample, {
      label: 'Open your claim',
      url: sample.actionUrl as string,
    })
    expect(c?.eyebrow).toBe('Claim R-3 · New message')
    expect(c?.ownsNote).toBe(true)
    expect(c?.blocks[0]).toMatchObject({
      kind: 'quote',
      tone: 'accent',
      text: expect.stringContaining('replacement goes out tomorrow'),
    })
    expect(c?.blocks).toContainEqual({
      kind: 'button',
      label: 'Open your claim',
      url: 'https://waimers.example/account/orders/42/requests/3',
    })
  })

  it('renders the subject, the message once and the claim link in both parts', async () => {
    const out = await renderEmail('claim_message', sample)
    expect(out.subject).toBe('Update on your claim R-3')
    expect(out.text).toContain('A replacement goes out tomorrow.')
    expect(out.text).toContain('https://waimers.example/account/orders/42/requests/3')
    expect(out.html.split('replacement goes out tomorrow').length - 1).toBe(1)
    expect(out.html).toContain('https://waimers.example/account/orders/42/requests/3')
  })
})
