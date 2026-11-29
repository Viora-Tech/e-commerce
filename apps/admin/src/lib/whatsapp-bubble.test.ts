import { describe, expect, it } from 'vitest'
import { bubbleParts, shortLinkLabel } from './whatsapp-bubble'

const pay = 'https://www.waimers.in/checkout/thank-you/D97?t=eyJvIjoiYWJjIiwiZSI6MTc2NH0.c2lnbmF0dXJl'

describe('shortLinkLabel', () => {
  it('drops the signed token and marks that the link goes on', () => {
    expect(shortLinkLabel(pay)).toBe('www.waimers.in/checkout/thank-you/D97…')
  })
  it('keeps a short plain link whole', () => {
    expect(shortLinkLabel('https://waimers.in/')).toBe('waimers.in')
  })
})

describe('bubbleParts', () => {
  it('splits text and links, leaving the full stop after a link as text', () => {
    expect(bubbleParts(`Pay: ${pay}. Thanks`)).toEqual([
      { kind: 'text', text: 'Pay: ' },
      { kind: 'link', href: pay, label: 'www.waimers.in/checkout/thank-you/D97…' },
      { kind: 'text', text: '. Thanks' },
    ])
  })
  it('returns plain text untouched', () => {
    expect(bubbleParts('No link here')).toEqual([{ kind: 'text', text: 'No link here' }])
  })
})
