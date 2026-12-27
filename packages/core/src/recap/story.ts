/** SOURCE OF TRUTH: the Year recap story — WHAT: turns one customer's facts for the year into the slides they see (full story for 2+ orders, the 3-slide story for one order, none for zero), hiding every slide whose data is missing / WHY: the page, the admin preview, the share card and the email all show the same numbers; pure so the rules are tested without a database */
import { wallClock } from '@commerce/dates'
import { giftFor, type RecapGift, type YearRecapSettings } from './schemas'

/** One order of the year, cancelled and test orders already left out. */
export type RecapOrderFact = {
  placedAt: Date
  /** Items on the order (gift cards left out). */
  items: number
  /** Discount codes and automatic discounts on the order, in shop paise. */
  discountPaise: number
  deliveredAt: Date | null
  city: string | null
}

/** One order line of the year (gift cards left out). */
export type RecapLineFact = {
  productId: string | null
  title: string
  variantTitle: string | null
  vendor: string | null
  quantity: number
  placedAt: Date
  deliveredAt: Date | null
}

/** Everything the story is built from; loaded by `recapFacts` (data.ts) or a sample. */
export type RecapFacts = {
  year: number
  timeZone: string
  firstName: string | null
  orders: RecapOrderFact[]
  lines: RecapLineFact[]
  /** productId → first image URL. */
  images: Record<string, string>
  /** The customer's first order ever (not cancelled), any year. */
  firstOrderAt: Date | null
  /** Every month the customer ordered in (any year), as yyyy-mm. */
  orderMonths: string[]
  /** Vendors the customer bought before this year (for "new to you"). */
  vendorsBefore: string[]
  /** Top X% of the year's customers by orders then items; null when outside the top quarter. */
  topPercent: number | null
  /** Loyalty points balance when the Loyalty app is on; null otherwise. */
  points: number | null
  /** Store-wide numbers, never other people's details. */
  store: {
    newCustomers: number
    /** Customers who bought the one-order customer's brand this year. */
    sameBrandShoppers: number | null
    /** Orders to the customer's city this year. */
    cityOrders: number | null
  }
  /** The customer's code when the recap was sent with one. */
  code: string | null
}

export type RecapProduct = {
  title: string
  variantTitle: string | null
  vendor: string | null
  image: string | null
  units: number
  /** yyyy-mm-dd the customer first bought it this year. */
  firstOn: string
}

export type HourBucket = 'early' | 'lunch' | 'evening' | 'night'

export type RecapSlide =
  | {
      id: 'intro'
      image: string | null
      /** Days of the year (0 = 1 January, store time) with at least one order, ascending. */
      orderDays: number[]
      /** 365 or 366. */
      daysInYear: number
    }
  | {
      id: 'orders'
      orders: number
      items: number
      /** Orders per month Jan–Dec; null with fewer than 2 orders. */
      months: number[] | null
      busiestMonth: number | null
    }
  | ({ id: 'product' } & RecapProduct)
  | {
      id: 'brand'
      name: string
      unitsFromBrand: number
      items: number
      brandsTried: number
      newToYou: number
      /** Up to 4 brand names for the chips; empty when only one brand. */
      brands: string[]
      /** Up to 4 brands with the items bought from each, most first (the top brand included). */
      brandUnits: { name: string; units: number }[]
    }
  | { id: 'saved'; savedPaise: number; discountPaise: number; image: string | null }
  | { id: 'hour'; hour: number; bucket: HourBucket; hours: number[] }
  | {
      id: 'since'
      /** yyyy-mm of the first order ever. */
      since: string
      months: number
      newThisYear: boolean
      /** The last 24 months up to December, true where the customer ordered. */
      dots: boolean[]
      points: number | null
    }
  | { id: 'rank'; topPercent: number }
  | ({ id: 'pick'; orderedOn: string; deliveredInDays: number | null } & RecapProduct)
  | {
      id: 'club'
      newCustomers: number
      brand: { name: string; shoppers: number } | null
      city: { name: string; orders: number } | null
    }
  | { id: 'thanks'; image: string | null }

export type RecapStory = {
  kind: 'full' | 'one' | 'none'
  year: number
  firstName: string | null
  orders: number
  items: number
  slides: RecapSlide[]
  gift: RecapGift | null
  /** yyyy-mm-dd the code stops working. */
  codeEndsOn: string
  code: string | null
  /** Short labels for the share card ("Pulsar fan", "Night owl"); never money. */
  badges: { brand: string | null; bucket: HourBucket | null }
}

/** Ranks shown: only the top quarter, rounded up to these. */
const RANK_STEPS = [1, 5, 10, 25] as const
/** "You saved" shows from ₹100. */
const MIN_SAVED_PAISE = 10_000
/** "Orders went to your city" shows from 10 orders. */
const MIN_CITY_ORDERS = 10

const ymd = (d: Date, tz: string) => wallClock(d, tz).toISOString().slice(0, 10)
const ym = (d: Date, tz: string) => wallClock(d, tz).toISOString().slice(0, 7)

/** Before 9 am, 9–5, 5–10 pm, after 10 pm. */
export function hourBucket(hour: number): HourBucket {
  if (hour < 5 || hour >= 22) return 'night'
  if (hour < 9) return 'early'
  if (hour < 17) return 'lunch'
  return 'evening'
}

/** The step a percentile rounds up to (3.2 → 5), or null outside the top quarter. */
export function rankStep(percent: number | null): number | null {
  if (percent === null || !Number.isFinite(percent) || percent <= 0) return null
  return RANK_STEPS.find((s) => percent <= s) ?? null
}

/** Most units; a tie goes to the one bought last. */
function topProduct(facts: RecapFacts): RecapProduct | null {
  const by = new Map<string, { line: RecapLineFact; units: number; first: Date; last: Date }>()
  for (const l of facts.lines) {
    const key = l.productId ?? `t:${l.title}`
    const row = by.get(key)
    if (row) {
      row.units += l.quantity
      if (l.placedAt < row.first) row.first = l.placedAt
      if (l.placedAt > row.last) {
        row.last = l.placedAt
        row.line = l
      }
    } else by.set(key, { line: l, units: l.quantity, first: l.placedAt, last: l.placedAt })
  }
  const best = [...by.values()].sort(
    (a, b) => b.units - a.units || b.last.getTime() - a.last.getTime(),
  )[0]
  if (!best?.line.title) return null
  return {
    title: best.line.title,
    variantTitle:
      best.line.variantTitle && best.line.variantTitle !== 'Default'
        ? best.line.variantTitle
        : null,
    vendor: best.line.vendor?.trim() || null,
    image: best.line.productId ? (facts.images[best.line.productId] ?? null) : null,
    units: best.units,
    firstOn: ymd(best.first, facts.timeZone),
  }
}

function brandSlide(facts: RecapFacts, items: number): RecapSlide | null {
  const units = new Map<string, number>()
  for (const l of facts.lines) {
    const v = l.vendor?.trim()
    if (v) units.set(v, (units.get(v) ?? 0) + l.quantity)
  }
  const ranked = [...units.entries()].sort((a, b) => b[1] - a[1])
  const top = ranked[0]
  if (!top) return null
  const before = new Set(facts.vendorsBefore.map((v) => v.trim().toLowerCase()))
  const newToYou = ranked.filter(([v]) => !before.has(v.toLowerCase())).length
  return {
    id: 'brand',
    name: top[0],
    unitsFromBrand: top[1],
    items,
    brandsTried: ranked.length,
    newToYou,
    brands: ranked.length > 1 ? ranked.slice(0, 4).map(([v]) => v) : [],
    brandUnits: ranked.slice(0, 4).map(([name, n]) => ({ name, units: n })),
  }
}

function hourSlide(facts: RecapFacts): RecapSlide | null {
  if (facts.orders.length < 2) return null
  const hours = Array.from({ length: 24 }, () => 0)
  const buckets = new Map<HourBucket, number>()
  for (const o of facts.orders) {
    const h = wallClock(o.placedAt, facts.timeZone).getUTCHours()
    hours[h] = (hours[h] ?? 0) + 1
    buckets.set(hourBucket(h), (buckets.get(hourBucket(h)) ?? 0) + 1)
  }
  const bucket = [...buckets.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 'evening'
  // The busiest hour inside the busiest bucket, so "11 PM" and "Night owl" agree.
  let hour = -1
  for (let h = 0; h < 24; h++) {
    if (hourBucket(h) !== bucket) continue
    if (hour < 0 || (hours[h] ?? 0) > (hours[hour] ?? 0)) hour = h
  }
  return { id: 'hour', hour, bucket, hours }
}

function sinceSlide(facts: RecapFacts): RecapSlide | null {
  if (!facts.firstOrderAt) return null
  const since = ym(facts.firstOrderAt, facts.timeZone)
  const [sy, sm] = since.split('-').map(Number) as [number, number]
  const months = Math.max(1, (facts.year - sy) * 12 + (12 - sm) + 1)
  const ordered = new Set(facts.orderMonths)
  const dots = Array.from({ length: 24 }, (_, i) => {
    const m = i % 12
    const y = facts.year - 1 + Math.floor(i / 12)
    return ordered.has(`${y}-${String(m + 1).padStart(2, '0')}`)
  })
  return {
    id: 'since',
    since,
    months,
    newThisYear: sy === facts.year,
    dots,
    points: facts.points && facts.points > 0 ? facts.points : null,
  }
}

/** 365 or 366. */
const daysIn = (year: number) => (Date.UTC(year + 1, 0, 1) - Date.UTC(year, 0, 1)) / 86_400_000

/** The days of the year with an order, in store time (0 = 1 January). */
function orderDaysOf(facts: RecapFacts): number[] {
  const start = Date.UTC(facts.year, 0, 1)
  const days = new Set<number>()
  for (const o of facts.orders) {
    const d = wallClock(o.placedAt, facts.timeZone)
    const day = Math.floor(
      (Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) - start) / 86_400_000,
    )
    if (day >= 0 && day < daysIn(facts.year)) days.add(day)
  }
  return [...days].sort((a, b) => a - b)
}

function monthsOf(facts: RecapFacts): number[] {
  const months = Array.from({ length: 12 }, () => 0)
  for (const o of facts.orders) {
    const m = wallClock(o.placedAt, facts.timeZone).getUTCMonth()
    months[m] = (months[m] ?? 0) + 1
  }
  return months
}

/** The first city named on the customer's orders (newest first). */
function cityOf(facts: RecapFacts): string | null {
  const newest = [...facts.orders].sort((a, b) => b.placedAt.getTime() - a.placedAt.getTime())
  return newest.find((o) => o.city?.trim())?.city?.trim() ?? null
}

function oneOrderSlides(facts: RecapFacts, product: RecapProduct | null): RecapSlide[] {
  const order = facts.orders[0]
  const slides: RecapSlide[] = []
  if (product && order) {
    const delivered = order.deliveredAt
    const days = delivered
      ? Math.max(1, Math.round((delivered.getTime() - order.placedAt.getTime()) / 86_400_000))
      : null
    slides.push({
      id: 'pick',
      ...product,
      orderedOn: ymd(order.placedAt, facts.timeZone),
      deliveredInDays: days,
    })
  }
  const city = cityOf(facts)
  slides.push({
    id: 'club',
    newCustomers: facts.store.newCustomers,
    brand:
      product?.vendor && facts.store.sameBrandShoppers && facts.store.sameBrandShoppers > 1
        ? { name: product.vendor, shoppers: facts.store.sameBrandShoppers }
        : null,
    city:
      city && facts.store.cityOrders && facts.store.cityOrders >= MIN_CITY_ORDERS
        ? { name: city, orders: facts.store.cityOrders }
        : null,
  })
  slides.push({ id: 'thanks', image: product?.image ?? null })
  return slides
}

/** The customer's recap: which story, its slides in order, and the gift on the last one. */
export function buildRecapStory(facts: RecapFacts, settings: YearRecapSettings): RecapStory {
  const orders = facts.orders.length
  const items = facts.orders.reduce((n, o) => n + o.items, 0)
  const product = topProduct(facts)
  const gift = orders > 0 ? giftFor(settings, orders) : null
  const base = {
    year: facts.year,
    firstName: facts.firstName?.trim() || null,
    orders,
    items,
    gift: gift && gift.kind !== 'none' ? gift : null,
    codeEndsOn: settings.codeEndsOn,
    code: facts.code,
  }
  if (orders === 0) {
    return { ...base, kind: 'none', slides: [], badges: { brand: null, bucket: null } }
  }
  if (orders === 1) {
    return {
      ...base,
      kind: 'one',
      slides: oneOrderSlides(facts, product),
      badges: { brand: product?.vendor ?? null, bucket: null },
    }
  }
  const months = monthsOf(facts)
  const busiest = months.indexOf(Math.max(...months))
  const discountPaise = facts.orders.reduce((n, o) => n + o.discountPaise, 0)
  const brand = brandSlide(facts, items)
  const hour = hourSlide(facts)
  const since = sinceSlide(facts)
  const rank = settings.showRank ? rankStep(facts.topPercent) : null
  const slides: (RecapSlide | null)[] = [
    {
      id: 'intro',
      image: product?.image ?? null,
      orderDays: orderDaysOf(facts),
      daysInYear: daysIn(facts.year),
    },
    { id: 'orders', orders, items, months, busiestMonth: busiest },
    product ? { id: 'product', ...product } : null,
    brand,
    settings.showSaved && discountPaise >= MIN_SAVED_PAISE
      ? { id: 'saved', savedPaise: discountPaise, discountPaise, image: product?.image ?? null }
      : null,
    hour,
    since,
    rank ? { id: 'rank', topPercent: rank } : null,
    { id: 'thanks', image: product?.image ?? null },
  ]
  return {
    ...base,
    kind: 'full',
    slides: slides.filter((s): s is RecapSlide => s !== null),
    badges: {
      brand: brand?.id === 'brand' ? brand.name : null,
      bucket: hour?.id === 'hour' ? hour.bucket : null,
    },
  }
}
