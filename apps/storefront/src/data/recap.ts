/** Words on a customer's Year recap page, its share sheet and share cards (Year recap app). */
import type { HourBucket, RecapSlide } from '@commerce/core/recap'

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
]

/** The shopper type each hour bucket earns (fixed rules: `hourBucket` in core). */
const TYPES: Record<HourBucket, string> = {
  early: 'Early Riser',
  lunch: 'Day Shopper',
  evening: 'Evening Player',
  night: 'Night Owl',
}

/** When each bucket's orders came in, for "How you earned it". */
const RANGES: Record<HourBucket, string> = {
  early: 'between 5 and 9 in the morning',
  lunch: 'between 9 AM and 5 PM',
  evening: 'between 5 and 10 in the evening',
  night: 'between 10 PM and 5 AM',
}

const TAGS: Record<HourBucket, string> = {
  early: 'First coffee, first cart.',
  lunch: 'Shopping on the lunch break.',
  evening: 'After work, before the match.',
  night: 'Best gaming hours, best shopping hours.',
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

export const recapContent = {
  pageTitle: (store: string, year: number) => `Your ${year} with ${store}`,
  chrome: {
    share: 'Share',
    close: 'Close',
    next: 'Next',
    back: 'Back',
    nextSlide: 'Next slide',
    backSlide: 'Previous slide',
    pause: 'Pause',
    play: 'Play',
    sound: 'Sound',
    keysHint: '← → to move · Space to pause · M for sound',
    progress: (i: number, n: number) => `Slide ${i} of ${n}`,
  },
  /** The chapter name in the footer, per slide. */
  chapters: {
    intro: 'Your year',
    orders: 'Your orders',
    product: 'Your pick',
    brand: 'Your brand',
    saved: 'You saved',
    hour: 'Shopper type',
    since: 'With us since',
    rank: 'Your rank',
    pick: 'Your pick',
    club: 'In good company',
    thanks: 'Thank you',
  } as Record<RecapSlide['id'], string>,
  intro: {
    title: (year: number) => `Your ${year}`,
    at: (store: string) => `at ${store}`,
    titleWide: (year: number, store: string) => `Your ${year} at ${store}.`,
    body: (name: string | null, days: number) =>
      `${name ? `${name}, every` : 'Every'} mark is a day of your year. The long violet ones are the ${plural(days, 'day', 'days')} you ordered.`,
    start: 'Start',
    orders: (n: number): string => (n === 1 ? 'order' : 'orders'),
    ringLabel: (days: number, year: number) =>
      `A ring of the days of ${year}, ${plural(days, 'order day', 'order days')} marked in violet`,
  },
  orders: {
    heading: (n: number) => `You ordered ${plural(n, 'time', 'times')}.`,
    body: (items: number, month: number | null) =>
      `${plural(items, 'piece', 'pieces')} of gear.${month === null ? '' : ` ${MONTHS[month] ?? ''} was your busiest month.`}`,
    busiest: 'Busiest',
    monthShort: (m: number) => (MONTHS[m] ?? '').slice(0, 3),
    monthLetter: (m: number) => (MONTHS[m] ?? '').charAt(0),
    barsLabel: (m: number) => `Orders per month; ${MONTHS[m] ?? ''} was the busiest`,
    ordersLabel: (n: number): string => (n === 1 ? 'order' : 'orders'),
    itemsLabel: (n: number): string => (n === 1 ? 'item' : 'items'),
    busiestLabel: 'busiest month',
  },
  product: {
    eyebrow: 'Your most-loved gear',
    body: (units: number) =>
      units > 1 ? `You came back to it: ${units} of them this year.` : 'Your top pick this year.',
  },
  brand: {
    heading: (brand: string) => `You were a ${brand} person.`,
    body: (units: number, items: number, others: string[]) =>
      `${units} of your ${plural(items, 'item', 'items')} came from one brand.${others.length ? ` ${others.join(' and ')} shared the rest.` : ''}`,
    count: (n: number) => plural(n, 'item', 'items'),
    note: 'Each block is one item you bought.',
  },
  saved: {
    heading: (amount: string) => `You saved ${amount}.`,
    body: 'From the discount codes on your orders this year.',
    codes: 'Discount codes',
    note: 'Saved = discounts on your orders this year.',
  },
  hour: {
    types: TYPES,
    heading: (type: string) => `You are a ${type}.`,
    earned: 'How you earned it',
    earnedLine: (n: number, total: number, bucket: HourBucket) =>
      `${n} of your ${total} orders came ${RANGES[bucket]}. ${TAGS[bucket]}`,
    mostOrders: 'most orders',
    hourNumber: (h: number) => String(h % 12 === 0 ? 12 : h % 12),
    amPm: (h: number) => (h < 12 ? 'AM' : 'PM'),
    ringLabel: (time: string) => `Orders by hour of the day; most came at ${time}`,
  },
  since: {
    heading: (month: string) => `With us since ${month}.`,
    headingNew: (year: number) => `New in ${year}. Welcome.`,
    body: (months: number) =>
      `${plural(months, 'month', 'months')}. Each dot is a month; violet ones are months you ordered.`,
    bodyNew: 'Each dot is a month; violet ones are months you ordered.',
    month: (m: number, year: string) => `${MONTHS[m] ?? ''} ${year}`,
    points: (n: number) => `${n.toLocaleString('en-IN')} points`,
    pointsNote: 'waiting in your account',
    dotsLabel: (n: number) => `${plural(n, 'month', 'months')} with an order in the last two years`,
  },
  rank: {
    top: (p: number) => `Top ${p}%`,
    of: (store: string) => `of ${store} shoppers this year`,
    body: 'Every bar is a slice of shoppers, ranked by orders. The tall one is you.',
    you: 'you',
    note: 'Ranked by orders and items, never by money.',
  },
  pick: {
    eyebrow: (year: number) => `Your ${year} pick`,
    body: (day: string) => `Ordered on ${day}. One great buy is all it takes.`,
  },
  club: {
    heading: 'You weren’t alone.',
    brand: (n: number, brand: string) =>
      `${n.toLocaleString('en-IN')} shoppers picked ${brand} this year. You’re one of the dots.`,
    city: (n: number, city: string) =>
      `${n.toLocaleString('en-IN')} orders went to ${city} this year. Yours is one of the dots.`,
    store: (n: number, store: string) =>
      `${n.toLocaleString('en-IN')} new shoppers found ${store} this year. You’re one of them.`,
    you: 'you',
    dotsLabel: 'A grid of shoppers with you marked in violet',
    delivered: (days: number) => `Delivered in ${plural(days, 'day', 'days')}`,
    ordered: (day: string) => `Ordered ${day}`,
  },
  thanks: {
    heading: 'Thanks for a great year.',
    headingOne: (name: string | null) =>
      name ? `Thanks for trying us, ${name}.` : 'Thanks for trying us.',
    gift: (offer: string, until: string) => `Here’s ${offer} your next order, until ${until}.`,
    giftLabel: (year: number) => `Your ${year} gift`,
    percent: (p: number) => `${p}% off`,
    amount: (a: string) => `${a} off`,
    over: (min: string) => `On orders over ${min}`,
    codeSoon: 'Your code arrives with your recap message.',
    copy: 'Copy',
    copied: 'Copied',
    shop: 'Shop now',
    share: 'Share my year',
    seeYou: (next: number) => `See you in ${next}.`,
  },
  share: {
    title: 'Share your year',
    pick: 'Pick what goes on your card',
    picked: (n: number, max: number) => `${n} of ${max}`,
    story: 'Story',
    square: 'Square',
    firstName: 'Show my first name',
    instagram: 'Instagram',
    whatsapp: 'WhatsApp',
    download: 'Download',
    copyLink: (host: string) => `Copy link · ${host}`,
    copied: 'Link copied',
    close: 'Close',
    making: 'Making your card…',
    failed: 'Could not make the card. Try again.',
    fileName: (year: number) => `my-${year}-recap.png`,
    shareText: (store: string) => `My year with ${store}.`,
  },
  /** The share card picture and the stats a shopper can put on it. */
  card: {
    title: (name: string | null, year: number) => (name ? `${name}’s ${year}` : `My ${year}`),
    orders: (n: number): string => (n === 1 ? 'order' : 'orders'),
    top: (p: number) => `Top ${p}%`,
    labels: {
      rank: 'shoppers',
      brand: 'top brand',
      hour: 'peak hour',
      orders: 'orders',
      items: 'items',
      month: 'busiest month',
    },
  },
  ended: {
    title: 'This recap has ended',
    body: 'The link stopped working on its end date. You can still visit the shop.',
    shop: 'Visit the shop',
  },
  /** `/recap`: the link a shop shares anywhere; the shopper signs in and sees their own. */
  start: {
    pageTitle: 'Your year recap',
    noneTitle: 'No recap for you yet',
    noneBody: (year: number) =>
      `Your recap shows the orders you placed in ${year}. We could not find any on this account. If you ordered with another email or phone number, sign in with that one.`,
    shop: 'Visit the shop',
    otherAccount: 'Use another account',
  },
}

export type RecapContent = typeof recapContent
