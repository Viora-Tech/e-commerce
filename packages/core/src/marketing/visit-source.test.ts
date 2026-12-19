/** SOURCE OF TRUTH: tests for the ad click beside a visit's source — WHAT: which landing is a Meta ad, the landing kept before the banner's answer, and what one beacon records / WHY: "Meta brought it" is said only for a click on the ad, and a later visit must not wipe it */
import { describe, expect, it } from 'vitest'
import {
  googleAdClickOf,
  metaAdClickOf,
  newestAdClick,
  parseAdClickTouch,
  readKeptLanding,
} from './ad-click'
import { decodeAttribution, encodeAttribution, withReferral } from './attribution'
import { readVisit } from './visit-source'

const now = new Date('2026-12-16T10:00:00.000Z')
const ago = (minutes: number) => new Date(now.getTime() - minutes * 60_000)
const DAY = 24 * 60
const AT_ISO = now.toISOString()

const TAGS =
  'utm_source=ig&utm_medium=paid_social&utm_campaign=Waimers%20Retargeting%20Dec&utm_content=New%20Sales%20ad&utm_term=Viewers&utm_id=120&placement=Instagram_Reels'
const ad = `https://w.in/products/pad?${TAGS}&fbclid=IwAR1`
const ADCLICK = {
  channel: 'paid_social',
  source: 'ig',
  campaign: 'Waimers Retargeting Dec',
  ad: 'New Sales ad',
  adSet: 'Viewers',
}

const read = (over: Partial<Parameters<typeof readVisit>[0]>) =>
  readVisit({
    landingUrl: 'https://w.in/cart',
    referrer: 'https://w.in/products/pad',
    storeHost: 'w.in',
    kept: null,
    previous: null,
    adClicks: true,
    now,
    ...over,
  })

describe('metaAdClickOf', () => {
  it("reads the live ads' tags", () => {
    expect(metaAdClickOf(ad, now)).toEqual({ ...ADCLICK, at: now.toISOString() })
  })

  it.each(['fb', 'ig', 'an', 'msg', 'th'])('knows the %s placement', (source) => {
    expect(
      metaAdClickOf(`https://w.in/?utm_source=${source}&utm_medium=paid_social`, now),
    ).not.toBeNull()
  })

  it.each([
    ['a bare fbclid (Facebook adds it to unpaid links)', 'https://w.in/?fbclid=IwAR1'],
    ['an unpaid social link', 'https://w.in/?utm_source=ig&utm_medium=social&fbclid=IwAR1'],
    ['a Google ad', 'https://w.in/?utm_source=google&utm_medium=cpc&gclid=x'],
    ['another network', 'https://w.in/?utm_source=pinterest&utm_medium=paid_social'],
    ['nonsense', 'not a url'],
  ])('is null for %s', (_what, url) => {
    expect(metaAdClickOf(url, now)).toBeNull()
  })
})

describe('googleAdClickOf', () => {
  const gad =
    'https://w.in/products/pad?gclid=Cj0KCQ&utm_campaign=Search%20Pads&utm_term=glass%20pad'
  it.each([
    ['a gclid', 'https://w.in/?gclid=Cj0KCQ'],
    ['a gbraid (iOS)', 'https://w.in/?gbraid=0AAAAA'],
    ['a wbraid', 'https://w.in/?wbraid=CkQKCQ'],
    ['google / cpc tags', 'https://w.in/?utm_source=google&utm_medium=cpc'],
    ['a gclid with google tags', 'https://w.in/?utm_source=google&utm_medium=cpc&gclid=x'],
  ])('knows %s', (_what, url) => {
    expect(googleAdClickOf(url, now)).toMatchObject({ channel: 'paid_search', source: 'google' })
  })

  it('keeps the campaign and keyword', () => {
    expect(googleAdClickOf(gad, now)).toEqual({
      channel: 'paid_search',
      source: 'google',
      campaign: 'Search Pads',
      adSet: 'glass pad',
      at: now.toISOString(),
    })
  })

  it.each([
    ['organic Google', 'https://w.in/?utm_source=google&utm_medium=organic'],
    ['a Meta ad', ad],
    [
      'a gclid on a link the merchant tagged as email',
      'https://w.in/?utm_source=newsletter&gclid=x',
    ],
    ['nonsense', 'not a url'],
  ])('is null for %s', (_what, url) => {
    expect(googleAdClickOf(url, now)).toBeNull()
  })

  it('reads a stored Google click back as Google, and an old click without a channel as Meta', () => {
    expect(parseAdClickTouch({ channel: 'paid_search', at: AT_ISO })?.channel).toBe('paid_search')
    expect(parseAdClickTouch({ at: AT_ISO })?.channel).toBe('paid_social')
  })
})

describe('readKeptLanding', () => {
  it("takes the store's own landing of the last 7 days and nothing else", () => {
    const at = ago(60).getTime()
    expect(readKeptLanding({ url: `${ad}&email=a@b.in`, at }, 'w.in', now)?.url).not.toContain(
      'email',
    )
    expect(readKeptLanding({ url: ad, at }, 'other.in', now)).toBeNull()
    expect(readKeptLanding({ url: ad, at: ago(8 * DAY).getTime() }, 'w.in', now)).toBeNull()
    expect(readKeptLanding({ url: ad, at: 'x' }, 'w.in', now)).toBeNull()
    expect(readKeptLanding(undefined, 'w.in', now)).toBeNull()
  })
})

describe('readVisit', () => {
  it('a yes two pages after the ad records the ad, not Direct', () => {
    const v = read({ kept: { url: ad, at: ago(4) } })
    expect(v.current).toMatchObject({ channel: 'paid_social', landing: '/products/pad' })
    expect(v.picked).toMatchObject({
      channel: 'paid_social',
      adClick: { ...ADCLICK, at: ago(4).toISOString() },
    })
    expect(v.newAdClick).toBe(true)
  })

  it('a yes on a direct visit days later counts that visit as direct and credits the ad', () => {
    const v = read({ referrer: null, kept: { url: ad, at: ago(2 * DAY) } })
    expect(v.current.channel).toBe('direct')
    expect(v.picked).toMatchObject({ channel: 'paid_social', at: ago(2 * DAY).toISOString() })
  })

  it('a later Google visit is the source, with the ad click kept beside it', () => {
    const first = read({ landingUrl: ad, referrer: null, now: ago(DAY) }).picked
    const v = read({ referrer: 'https://www.google.com/', previous: first })
    expect(v.picked).toMatchObject({
      channel: 'organic_search',
      adClick: { campaign: 'Waimers Retargeting Dec' },
    })
    expect(v.newAdClick).toBe(false)
  })

  it('the same click on later pages is not new; another ad is', () => {
    const kept = { url: ad, at: ago(1) }
    const first = read({ landingUrl: ad, referrer: null, kept }).picked
    expect(first.adClick?.at).toBe(ago(1).toISOString())
    expect(read({ kept, previous: first }).newAdClick).toBe(false)
    const other = ad.replace('New%20Sales', 'Claw').replace('IwAR1', 'IwAR2')
    const v = read({ landingUrl: other, kept, previous: first })
    expect(v.newAdClick).toBe(true)
    expect(v.picked.adClick?.ad).toBe('Claw ad')
  })

  it('drops a click older than 7 days, and every click without a yes to marketing', () => {
    const old = read({ landingUrl: ad, referrer: null, now: ago(8 * DAY) }).picked
    expect(read({ previous: old }).picked.adClick).toBeUndefined()
    const fresh = read({ landingUrl: ad, referrer: null, now: ago(5) }).picked
    const no = read({ previous: fresh, kept: { url: ad, at: ago(5) }, adClicks: false })
    expect(no.picked.adClick).toBeUndefined()
    expect(no.picked.channel).toBe('paid_social')
    expect(no.newAdClick).toBe(false)
  })

  it('a Google ad landing keeps a Google Ads click and says google / cpc', () => {
    const v = read({
      landingUrl: 'https://w.in/?gclid=Cj0KCQ',
      referrer: 'https://www.google.com/',
    })
    expect(v.picked).toMatchObject({
      channel: 'paid_search',
      source: 'google',
      medium: 'cpc',
      adClick: { channel: 'paid_search', source: 'google' },
    })
    expect(v.newAdClick).toBe(true)
  })

  it('a Google click kept before the yes counts, and the newest of Meta and Google wins', () => {
    const meta = read({ landingUrl: ad, referrer: null, now: ago(60) }).picked
    const v = read({ kept: { url: 'https://w.in/?gbraid=0AAAAA', at: ago(10) }, previous: meta })
    expect(v.picked.adClick).toMatchObject({ channel: 'paid_search', at: ago(10).toISOString() })
  })

  it('a reload the browser could not keep stays the same click', () => {
    const previous = metaAdClickOf(ad, ago(3))
    const again = { href: ad, kept: null, previous, now, repeatMs: 30 * 60_000 }
    expect(newestAdClick(again)?.at).toBe(ago(3).toISOString())
  })
})

describe('the attribution cookie', () => {
  it('carries the ad click, fits a cookie, and keeps it past an affiliate link', () => {
    const long = 'दिवाली'.repeat(60)
    const url = `https://w.in/?utm_source=ig&utm_medium=paid_social&utm_campaign=${long}&utm_content=${long}&utm_term=${long}`
    const { picked } = read({ landingUrl: url, referrer: null })
    const cookie = encodeAttribution(picked)
    expect(cookie.length).toBeLessThan(4000)
    expect(decodeAttribution(cookie)?.adClick?.campaign).toBe(picked.adClick?.campaign)
    const sale = withReferral(picked, { code: 'riya', at: new Date(now.getTime() + 1000) })
    expect(sale).toMatchObject({ channel: 'affiliate', adClick: { source: 'ig' } })
  })
})
