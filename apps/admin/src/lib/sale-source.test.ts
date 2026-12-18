import { describe, expect, it } from 'vitest'
import { saleSourceContent } from '@/data/sale-source'
import {
  adClickLabel,
  adClickText,
  recordedTouch,
  saleSourceLabel,
  saleSourceRows,
  sourceMedium,
} from './sale-source'

const AT = '2026-11-18T10:00:00.000Z'

describe('saleSourceRows', () => {
  it('lists the channel, then only what the visit recorded', () => {
    const rows = saleSourceRows(
      {
        channel: 'paid_search',
        source: 'google',
        medium: 'cpc',
        campaign: 'diwali',
        referrer: 'google.com',
        landing: '/products/pad',
        at: AT,
      },
      saleSourceContent,
    )
    expect(rows.map((r) => [r.key, r.value])).toEqual([
      ['channel', 'Google Ads'],
      ['cameFrom', 'google.com'],
      ['sourceMedium', 'google / cpc'],
      ['campaign', 'diwali'],
      ['landing', '/products/pad'],
    ])
  })

  it('shows a direct visit as the channel alone, and an affiliate code when there is one', () => {
    expect(saleSourceRows({ channel: 'direct', at: AT }, saleSourceContent)).toEqual([
      { key: 'channel', label: 'Channel', value: 'Direct' },
    ])
    const rows = saleSourceRows({ channel: 'affiliate', ref: 'riya', at: AT }, saleSourceContent)
    expect(rows.at(-1)).toEqual({ key: 'affiliate', label: 'Affiliate code', value: 'riya' })
  })

  it('keeps a channel it has no name for as recorded', () => {
    expect(saleSourceRows({ channel: 'newsletter_v2' }, saleSourceContent)[0]?.value).toBe(
      'newsletter_v2',
    )
  })
})

describe('adClickText', () => {
  const when = () => '14 Dec, 7:10 pm'
  const adClick = { campaign: 'Waimers Retargeting Dec', ad: 'New Sales ad', at: AT }

  it('names the campaign, the ad and the time, and nothing without a click', () => {
    expect(adClickText({ channel: 'direct', adClick }, saleSourceContent, when)).toBe(
      'Waimers Retargeting Dec · New Sales ad · 14 Dec, 7:10 pm',
    )
    expect(adClickText({ channel: 'direct' }, saleSourceContent, when)).toBeNull()
    expect(adClickText(null, saleSourceContent, when)).toBeNull()
  })

  it('says when it was matched by contact, and when Meta sent no names', () => {
    expect(
      adClickText({ adClick: { at: AT, matchedBy: 'contact' } }, saleSourceContent, when),
    ).toBe('Ad name not sent · 14 Dec, 7:10 pm · matched by email or phone')
  })

  it('a click alone is no recorded visit', () => {
    expect(recordedTouch({ adClick })).toBeNull()
    expect(recordedTouch({ channel: 'direct', adClick })?.channel).toBe('direct')
  })
})

describe('sourceMedium', () => {
  it('joins what is there and is null without UTM tags', () => {
    expect(sourceMedium({ channel: 'social', source: 'instagram' })).toBe('instagram')
    expect(sourceMedium({ channel: 'email', medium: 'email' })).toBe('email')
    expect(sourceMedium({ channel: 'direct' })).toBeNull()
  })
})

describe('saleSourceLabel', () => {
  it('names an AI agent or social channel as the card does', () => {
    expect(
      saleSourceLabel({ channel: 'ai_assistant', referrer: 'chatgpt.com' }, saleSourceContent),
    ).toBe('ChatGPT')
    expect(saleSourceLabel({ channel: 'social', source: 'instagram' }, saleSourceContent)).toBe(
      'Instagram',
    )
  })

  it('calls paid search from Google "Google Ads", in the list and on the card', () => {
    const touch = { channel: 'paid_search', source: 'google', medium: 'cpc' }
    expect(saleSourceLabel(touch, saleSourceContent)).toBe('Google Ads')
    expect(saleSourceRows(touch, saleSourceContent)[0]).toMatchObject({ value: 'Google Ads' })
  })

  it('labels a Google ad click apart from a Meta one', () => {
    const at = '2026-12-18T10:00:00.000Z'
    expect(adClickLabel({ adClick: { channel: 'paid_search', at } }, saleSourceContent)).toBe(
      'Google Ads click',
    )
    expect(adClickLabel({ adClick: { at } }, saleSourceContent)).toBe('Meta ad click')
  })

  it('falls back to the marketing channel, then to not tracked', () => {
    expect(saleSourceLabel({ channel: 'paid_search', source: 'bing' }, saleSourceContent)).toBe(
      'Paid search',
    )
    expect(saleSourceLabel({ channel: 'newsletter_v2' }, saleSourceContent)).toBe('newsletter_v2')
    expect(saleSourceLabel(null, saleSourceContent)).toBe('Not tracked')
  })
})
