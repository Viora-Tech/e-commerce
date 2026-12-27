import { describe, expect, it } from 'vitest'
import { YearRecapSettingsSchema } from './schemas'
import { buildRecapStory, hourBucket, type RecapFacts, rankStep } from './story'

const settings = YearRecapSettingsSchema.parse({})
const at = (iso: string) => new Date(iso)

/** A customer with `orders` orders in 2026 (store time Asia/Kolkata). */
function facts(over: Partial<RecapFacts> = {}): RecapFacts {
  return {
    year: 2026,
    timeZone: 'Asia/Kolkata',
    firstName: 'Arjun',
    orders: [
      {
        placedAt: at('2026-03-14T17:30:00Z'),
        items: 2,
        discountPaise: 20000,
        deliveredAt: null,
        city: 'Pune',
      },
      {
        placedAt: at('2026-03-20T17:10:00Z'),
        items: 1,
        discountPaise: 0,
        deliveredAt: null,
        city: 'Pune',
      },
      {
        placedAt: at('2026-07-02T17:45:00Z'),
        items: 1,
        discountPaise: 5000,
        deliveredAt: null,
        city: 'Pune',
      },
    ],
    lines: [
      {
        productId: 'p1',
        title: 'X2 Mouse',
        variantTitle: 'Black',
        vendor: 'Pulsar',
        quantity: 2,
        placedAt: at('2026-03-14T17:30:00Z'),
        deliveredAt: null,
      },
      {
        productId: 'p2',
        title: '60HE',
        variantTitle: null,
        vendor: 'Wooting',
        quantity: 1,
        placedAt: at('2026-03-20T17:10:00Z'),
        deliveredAt: null,
      },
      {
        productId: 'p1',
        title: 'X2 Mouse',
        variantTitle: 'Black',
        vendor: 'Pulsar',
        quantity: 1,
        placedAt: at('2026-07-02T17:45:00Z'),
        deliveredAt: null,
      },
    ],
    images: { p1: 'https://cdn.test/p1.png' },
    firstOrderAt: at('2025-02-01T10:00:00Z'),
    orderMonths: ['2025-02', '2026-03', '2026-07'],
    vendorsBefore: ['Pulsar'],
    topPercent: 4.2,
    points: 940,
    store: { newCustomers: 600, sameBrandShoppers: null, cityOrders: null },
    code: null,
    ...over,
  }
}

const ids = (f: RecapFacts, s = settings) => buildRecapStory(f, s).slides.map((x) => x.id)

describe('buildRecapStory', () => {
  it('gives a repeat customer the full story in order', () => {
    const story = buildRecapStory(facts(), settings)
    expect(story.kind).toBe('full')
    expect(story.orders).toBe(3)
    expect(story.items).toBe(4)
    expect(ids(facts())).toEqual([
      'intro',
      'orders',
      'product',
      'brand',
      'saved',
      'hour',
      'since',
      'rank',
      'thanks',
    ])
  })

  it('picks the most-bought product with its photo', () => {
    const product = buildRecapStory(facts(), settings).slides.find((s) => s.id === 'product')
    expect(product).toMatchObject({
      title: 'X2 Mouse',
      units: 3,
      image: 'https://cdn.test/p1.png',
      firstOn: '2026-03-14',
    })
  })

  it('keeps a product slide without a photo (image null) and never invents one', () => {
    const product = buildRecapStory(facts({ images: {} }), settings).slides.find(
      (s) => s.id === 'product',
    )
    expect(product).toMatchObject({ image: null })
  })

  it('counts brands tried and the ones new this year', () => {
    const brand = buildRecapStory(facts(), settings).slides.find((s) => s.id === 'brand')
    expect(brand).toMatchObject({ name: 'Pulsar', unitsFromBrand: 3, brandsTried: 2, newToYou: 1 })
  })

  it('counts the items from each brand for the brand blocks', () => {
    const brand = buildRecapStory(facts(), settings).slides.find((s) => s.id === 'brand')
    expect(brand).toMatchObject({
      brandUnits: [
        { name: 'Pulsar', units: 3 },
        { name: 'Wooting', units: 1 },
      ],
    })
  })

  it('marks the order days of the year in store time for the day ring', () => {
    const intro = buildRecapStory(
      facts({
        orders: [
          ...facts().orders,
          // 31 Dec 20:00 UTC is 1 Jan 2027 in Kolkata: not a day of 2026.
          {
            placedAt: at('2026-12-31T20:00:00Z'),
            items: 1,
            discountPaise: 0,
            deliveredAt: null,
            city: null,
          },
          // A second order on 14 March counts once.
          {
            placedAt: at('2026-03-14T05:00:00Z'),
            items: 1,
            discountPaise: 0,
            deliveredAt: null,
            city: null,
          },
        ],
      }),
      settings,
    ).slides.find((s) => s.id === 'intro')
    // 14 Mar = day 72, 20 Mar = 78, 2 Jul = 182 (2026 is not a leap year).
    expect(intro).toMatchObject({ orderDays: [72, 78, 182], daysInYear: 365 })
  })

  it('hides the rank slide outside the top quarter and when turned off', () => {
    expect(ids(facts({ topPercent: null }))).not.toContain('rank')
    expect(ids(facts(), { ...settings, showRank: false })).not.toContain('rank')
  })

  it('hides money saved when small or turned off', () => {
    const small = facts({ orders: facts().orders.map((o) => ({ ...o, discountPaise: 100 })) })
    expect(ids(small)).not.toContain('saved')
    expect(ids(facts(), { ...settings, showSaved: false })).not.toContain('saved')
  })

  it('hides the brand slide when no line has a vendor', () => {
    const f = facts({ lines: facts().lines.map((l) => ({ ...l, vendor: null })) })
    expect(ids(f)).not.toContain('brand')
  })

  it('leaves points off when the Loyalty app is not on', () => {
    const since = buildRecapStory(facts({ points: null }), settings).slides.find(
      (s) => s.id === 'since',
    )
    expect(since).toMatchObject({ points: null })
  })

  it('finds the busiest hour in store time (night owl)', () => {
    const hour = buildRecapStory(facts(), settings).slides.find((s) => s.id === 'hour')
    // 17:30Z is 23:00 in Kolkata.
    expect(hour).toMatchObject({ bucket: 'night', hour: 23 })
  })

  it('gives a one-order customer the 3-slide story and the one-order gift', () => {
    const one = facts({
      orders: [
        {
          placedAt: at('2026-05-01T06:00:00Z'),
          items: 1,
          discountPaise: 0,
          deliveredAt: at('2026-05-04T06:00:00Z'),
          city: 'Pune',
        },
      ],
      lines: [
        {
          productId: 'p2',
          title: '60HE',
          variantTitle: null,
          vendor: 'Wooting',
          quantity: 1,
          placedAt: at('2026-05-01T06:00:00Z'),
          deliveredAt: at('2026-05-04T06:00:00Z'),
        },
      ],
      store: { newCustomers: 600, sameBrandShoppers: 103, cityOrders: 47 },
    })
    const story = buildRecapStory(one, settings)
    expect(story.kind).toBe('one')
    expect(story.slides.map((s) => s.id)).toEqual(['pick', 'club', 'thanks'])
    expect(story.slides[0]).toMatchObject({ deliveredInDays: 3 })
    expect(story.gift).toMatchObject({ kind: 'fixed', amountPaise: 30000 })
  })

  it('gives nothing to a customer with no orders in the year', () => {
    expect(buildRecapStory(facts({ orders: [], lines: [] }), settings).kind).toBe('none')
  })

  it('has no gift when the code is set to none', () => {
    const story = buildRecapStory(facts(), {
      ...settings,
      gift: { ...settings.gift, kind: 'none' },
    })
    expect(story.gift).toBeNull()
  })
})

describe('hourBucket and rankStep', () => {
  it('names the hours', () => {
    expect([3, 7, 13, 19, 23].map(hourBucket)).toEqual([
      'night',
      'early',
      'lunch',
      'evening',
      'night',
    ])
  })
  it('rounds the rank up to a friendly step, none past 25%', () => {
    expect([0.4, 4.2, 9, 20, 30].map(rankStep)).toEqual([1, 5, 10, 25, null])
  })
})
