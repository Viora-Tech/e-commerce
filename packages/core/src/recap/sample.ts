/** SOURCE OF TRUTH: Year recap sample stories — WHAT: the built-in sample facts (a six-order and a one-order customer) the admin preview shows when the store has no fitting customer yet / WHY: the merchant sees every slide before anyone has ordered twice; never sent to anyone */
import type { RecapFacts } from './story'

const at = (iso: string) => new Date(iso)

/** "Arjun": 6 orders, 9 items, three brands, mostly late at night. */
function fullSample(year: number): RecapFacts {
  const y = String(year)
  const order = (md: string, hhmm: string, items: number, discountPaise = 0) => ({
    placedAt: at(`${y}-${md}T${hhmm}:00+05:30`),
    items,
    discountPaise,
    deliveredAt: null,
    city: 'Bengaluru',
  })
  const line = (md: string, title: string, vendor: string, quantity = 1) => ({
    productId: null,
    title,
    variantTitle: null,
    vendor,
    quantity,
    placedAt: at(`${y}-${md}T23:10:00+05:30`),
    deliveredAt: null,
  })
  return {
    year,
    timeZone: 'Asia/Kolkata',
    firstName: 'Arjun',
    orders: [
      order('03-14', '23:10', 2, 30_000),
      order('05-02', '22:40', 1),
      order('08-09', '23:20', 2, 40_000),
      order('08-21', '22:15', 1),
      order('10-05', '13:05', 2),
      order('11-28', '23:45', 1),
    ],
    lines: [
      line('03-14', 'X2 CL Wireless', 'Pulsar', 2),
      line('05-02', 'Glass mouse pad', 'Waimers'),
      line('08-09', 'X2 CL Wireless', 'Pulsar'),
      line('08-09', '60HE v2', 'Wooting'),
      line('08-21', 'Superglide skates', 'Pulsar'),
      line('10-05', 'Glass mouse pad', 'Waimers', 2),
      line('11-28', 'Grip tape', 'Waimers'),
    ],
    images: {},
    firstOrderAt: at(`${year - 1}-03-02T20:00:00+05:30`),
    orderMonths: [
      `${year - 1}-03`,
      `${year - 1}-07`,
      `${year - 1}-11`,
      `${y}-03`,
      `${y}-05`,
      `${y}-08`,
      `${y}-10`,
      `${y}-11`,
    ],
    vendorsBefore: ['Waimers'],
    topPercent: 4.2,
    points: 940,
    store: { newCustomers: 638, sameBrandShoppers: null, cityOrders: null },
    code: null,
  }
}

/** "Meera": one keyboard, delivered in three days. */
function oneSample(year: number): RecapFacts {
  const placedAt = at(`${year}-08-12T19:30:00+05:30`)
  const deliveredAt = at(`${year}-08-15T14:00:00+05:30`)
  return {
    year,
    timeZone: 'Asia/Kolkata',
    firstName: 'Meera',
    orders: [{ placedAt, items: 1, discountPaise: 0, deliveredAt, city: 'Pune' }],
    lines: [
      {
        productId: null,
        title: '60HE v2 Aluminium',
        variantTitle: null,
        vendor: 'Wooting',
        quantity: 1,
        placedAt,
        deliveredAt,
      },
    ],
    images: {},
    firstOrderAt: placedAt,
    orderMonths: [`${year}-08`],
    vendorsBefore: [],
    topPercent: null,
    points: null,
    store: { newCustomers: 638, sameBrandShoppers: 103, cityOrders: 47 },
    code: null,
  }
}

export function sampleRecapFacts(kind: 'full' | 'one', year: number): RecapFacts {
  return kind === 'full' ? fullSample(year) : oneSample(year)
}
