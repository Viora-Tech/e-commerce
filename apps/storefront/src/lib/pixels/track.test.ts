import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { type BrowserPixel, fbqData, initPixels, sendPixelEvent } from './track'

const fbq = vi.fn()
const beacons: string[] = []

beforeEach(() => {
  fbq.mockReset()
  beacons.length = 0
  vi.stubGlobal('window', { fbq, location: { href: 'https://w.in/p/x', pathname: '/p/x' } })
  vi.stubGlobal('navigator', {
    sendBeacon: (_url: string, body: Blob) => {
      void body.text().then((t) => beacons.push(t))
      return true
    },
  })
})
afterEach(() => {
  vi.unstubAllGlobals()
})

const placed: BrowserPixel = {
  id: '1111111111',
  events: ['PageView', 'Purchase'],
  browserPurchase: true,
}
const delivered: BrowserPixel = {
  id: '2222222222',
  events: ['PageView', 'Purchase'],
  browserPurchase: false,
}
const pageOnly: BrowserPixel = { id: '3333333333', events: ['PageView'], browserPurchase: true }

describe('pixel events in the browser', () => {
  it('maps values to rupees and content ids', () => {
    expect(
      fbqData({ name: 'Purchase', valuePaise: 149_900, contentIds: ['v1'], numItems: 2 }),
    ).toEqual({
      value: 1499,
      currency: 'INR',
      content_ids: ['v1'],
      content_type: 'product',
      num_items: 2,
    })
    expect(fbqData({ name: 'PageView' })).toEqual({})
  })

  it('sends Purchase only to "placed" pixels with it on, with one shared event id', async () => {
    sendPixelEvent([placed, delivered, pageOnly], { name: 'Purchase', eventId: 'ord_abc' })
    expect(fbq).toHaveBeenCalledTimes(1)
    expect(fbq).toHaveBeenCalledWith(
      'trackSingle',
      '1111111111',
      'Purchase',
      {},
      { eventID: 'ord_abc' },
    )
    await new Promise((r) => setTimeout(r, 0))
    expect(JSON.parse(beacons[0] as string)).toMatchObject({ name: 'Purchase', eventId: 'ord_abc' })
  })

  it('tells the collector how many were added, for AddToCart only', async () => {
    const add: BrowserPixel = { id: '4444444444', events: ['AddToCart'], browserPurchase: true }
    sendPixelEvent([add], {
      name: 'AddToCart',
      eventId: 'atc_v1_1',
      variantId: 'v1',
      valuePaise: 99_800,
      numItems: 2,
    })
    sendPixelEvent([add], { name: 'PageView', eventId: '0199a000-0000-7000-8000-000000000001' })
    await new Promise((r) => setTimeout(r, 0))
    const sent = beacons.map((b) => JSON.parse(b) as Record<string, unknown>)
    expect(sent.find((b) => b.name === 'AddToCart')).toMatchObject({ quantity: 2 })
    expect(sent.find((b) => b.name === 'PageView')).not.toHaveProperty('quantity')
    expect(fbq).toHaveBeenCalledWith(
      'trackSingle',
      '4444444444',
      'AddToCart',
      { value: 998, currency: 'INR', content_ids: ['v1'], content_type: 'product', num_items: 2 },
      { eventID: 'atc_v1_1' },
    )
  })

  it('initialises each pixel with the hashed matching, or plainly without it', () => {
    const em = 'a'.repeat(64)
    initPixels([placed, delivered], { em })
    initPixels([pageOnly], null)
    expect(fbq.mock.calls).toEqual([
      ['init', '1111111111', { em }],
      ['init', '2222222222', { em }],
      ['init', '3333333333'],
    ])
  })

  it('events never carry customer details to the pixel or the collector', async () => {
    const pay: BrowserPixel = {
      id: '5555555555',
      events: ['AddPaymentInfo'],
      browserPurchase: true,
    }
    sendPixelEvent([pay], { name: 'AddPaymentInfo', eventId: 'api_c1_upi' })
    expect(fbq.mock.calls.map((c) => c[0])).toEqual(['trackSingle'])
    await new Promise((r) => setTimeout(r, 0))
    expect(Object.keys(JSON.parse(beacons[0] as string)).sort()).toEqual(['eventId', 'name', 'url'])
  })

  it('sends Search with the words searched for, to the pixel and the collector', async () => {
    const search: BrowserPixel = { id: '6666666666', events: ['Search'], browserPurchase: true }
    const id = '0199a000-0000-7000-8000-000000000002'
    sendPixelEvent([search], { name: 'Search', eventId: id, searchString: ' gaming mouse ' })
    expect(fbq).toHaveBeenCalledWith(
      'trackSingle',
      '6666666666',
      'Search',
      { search_string: 'gaming mouse' },
      { eventID: id },
    )
    await new Promise((r) => setTimeout(r, 0))
    expect(JSON.parse(beacons[0] as string)).toMatchObject({
      name: 'Search',
      searchString: ' gaming mouse ',
    })
  })

  it('sends Purchase once per order from this browser, with the kept ad landing page', async () => {
    const store = new Map<string, string>()
    const localStorage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => store.set(k, v),
      removeItem: (k: string) => store.delete(k),
    }
    store.set(
      'wc_ad_click',
      JSON.stringify({
        fbclid: 'IwAR1',
        at: Date.now() - 60_000,
        landingUrl: 'https://w.in/collections/sale?utm_source=facebook&fbclid=IwAR1',
      }),
    )
    vi.stubGlobal('window', {
      fbq,
      localStorage,
      location: { href: 'https://w.in/checkout/thank-you/1', pathname: '/checkout/thank-you/1' },
    })
    sendPixelEvent([placed], { name: 'Purchase', eventId: 'ord_once' })
    sendPixelEvent([placed], { name: 'Purchase', eventId: 'ord_once' })
    expect(fbq).toHaveBeenCalledTimes(1)
    await new Promise((r) => setTimeout(r, 0))
    expect(beacons).toHaveLength(1)
    expect(JSON.parse(beacons[0] as string)).toMatchObject({
      landingUrl: 'https://w.in/collections/sale?utm_source=facebook&fbclid=IwAR1',
    })
  })

  it('sends nothing from sign-in pages', () => {
    vi.stubGlobal('window', {
      fbq,
      location: {
        href: 'https://w.in/account/login/link?token=x',
        pathname: '/account/login/link',
      },
    })
    sendPixelEvent([placed], { name: 'PageView', eventId: '0199a000-0000-7000-8000-000000000001' })
    expect(fbq).not.toHaveBeenCalled()
  })
})
