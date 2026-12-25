/** Words on a customer's Year recap page, its share sheet and share cards (Year recap app). */
import type { HourBucket } from '@commerce/core/recap'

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

const HOUR_LINES: Record<HourBucket, { line: string; tag: string; badge: string }> = {
  early: {
    line: 'Most of your orders came in before 9 in the morning.',
    tag: 'Early riser.',
    badge: 'Early riser',
  },
  lunch: {
    line: 'Most of your orders came in during the day.',
    tag: 'Lunch-break shopper.',
    badge: 'Day shopper',
  },
  evening: {
    line: 'Most of your orders came in between 5 and 10 in the evening.',
    tag: 'Evening player.',
    badge: 'Evening player',
  },
  night: {
    line: 'Most of your orders came in after 10 at night.',
    tag: 'Night owl, unlocked.',
    badge: 'Night owl',
  },
}

export const recapContent = {
  pageTitle: (store: string, year: number) => `Your ${year} with ${store}`,
  chrome: {
    share: 'Share',
    close: 'Close',
    next: 'Next slide',
    back: 'Previous slide',
    pause: 'Pause',
    play: 'Play',
    move: 'move',
    pauseHint: 'pause · click anywhere to go on',
    counter: (i: number, n: number) =>
      `${String(i).padStart(2, '0')} / ${String(n).padStart(2, '0')}`,
    progress: (i: number, n: number) => `Slide ${i} of ${n}`,
  },
  intro: {
    eyebrow: 'Your year in gear',
    heading: (name: string | null, year: number) =>
      name ? `${name}, this was your ${year}.` : `This was your ${year}.`,
    body: (slides: number) => `${slides} quick slides about the gear you picked. Tap to begin.`,
    bodyWide: (slides: number) => `${slides} quick slides about the gear you picked this year.`,
    start: 'Start my recap',
  },
  orders: {
    eyebrow: 'This year you placed',
    orders: (n: number): string => (n === 1 ? 'order' : 'orders'),
    items: (n: number) => `with ${n} ${n === 1 ? 'item' : 'items'}`,
    inside: 'inside them.',
    wide: (orders: number, items: number) => ({
      lead: `${orders} orders with ${items} `,
      gold: items === 1 ? 'item' : 'items',
      tail: ' inside.',
    }),
    busiest: 'Busiest month',
    month: (m: number) => MONTHS[m] ?? '',
    monthLetter: (m: number) => (MONTHS[m] ?? '').charAt(0),
    monthOrders: (n: number) => `${n} ${n === 1 ? 'order' : 'orders'}`,
  },
  product: {
    eyebrow: 'Most-bought gear',
    bought: (n: number) => `Bought ${n}×`,
    firstOn: (day: string) => `First on ${day}`,
    yourTop: 'your most-bought item this year',
  },
  brand: {
    eyebrow: 'Your go-to brand',
    line: (units: number, items: number, brand: string) =>
      `${units} of your ${items} items came from ${brand}.`,
    tail: 'You know what you like.',
    tried: 'brands tried',
    newToYou: 'new to you',
  },
  saved: {
    eyebrow: 'You saved',
    kept: 'kept in your pocket this year.',
    keptWide: 'Kept in your pocket this year.',
    codes: 'Discount codes',
    note: 'Saved = discounts on your orders this year.',
  },
  hour: {
    eyebrow: 'Your shopping hour',
    lines: HOUR_LINES,
    hourNumber: (h: number) => String(h % 12 === 0 ? 12 : h % 12),
    amPm: (h: number) => (h < 12 ? 'AM' : 'PM'),
    axis: ['12 am', '6 am', '12 pm', '6 pm', '11 pm'],
  },
  since: {
    eyebrow: (store: string) => `With ${store} since`,
    eyebrowNew: (year: number) => `New in ${year}`,
    months: (n: number) =>
      `${n} ${n === 1 ? 'month' : 'months'} of good gear. Thanks for sticking with us.`,
    welcome: 'Welcome aboard. Glad you found us.',
    dots: 'Each dot is a month. Gold = you ordered.',
    points: 'Your points',
  },
  rank: {
    eyebrow: 'You’re in the',
    top: (p: number) => `TOP ${p}%`,
    of: (store: string, year: number) => `of all ${store} shoppers in ${year}`,
    wide: 'One of our most loyal shoppers this year.',
    all: 'All shoppers',
    you: 'You',
    note: 'Ranked by orders and items, never by money.',
  },
  thanks: {
    heading: (name: string | null) => (name ? `Thank you, ${name}.` : 'Thank you.'),
    headingOne: (name: string | null) =>
      name ? `Thanks for trying us, ${name}.` : 'Thanks for trying us.',
    sub: (next: number) => `Here’s a little something for ${next}.`,
    subOne: 'Round two is on us.',
    subNoGift: (next: number) => `See you in ${next}.`,
    giftLabel: 'Your thank-you gift',
    giftLabelOne: 'Welcome-back gift',
    giftEyebrow: (next: number) => `A gift for ${next}`,
    giftEyebrowOne: 'Round two is on us',
    percent: (p: number) => `${p}% off`,
    amount: (a: string) => `${a} off`,
    terms: (min: string | null, until: string) =>
      `${min ? `orders over ${min}` : 'your next order'} · till ${until}`,
    codeSoon: 'Your code arrives with your recap message.',
    copy: 'Copy',
    copied: 'Copied',
    shop: 'Shop now',
    shareMine: 'Share my recap',
  },
  pick: {
    eyebrow: (name: string | null, year: number) =>
      name ? `Hi ${name} · Your ${year}` : `Your ${year}`,
    one: 'One order.',
    great: 'One great pick.',
    ordered: (day: string) => `Ordered ${day}`,
    door: (days: number) => `At your door in ${days} ${days === 1 ? 'day' : 'days'}`,
  },
  club: {
    eyebrow: 'Welcome to the club',
    line: (store: string, year: number) =>
      `new shoppers found ${store} in ${year}. You’re one of them.`,
    wide: (n: number, store: string) =>
      `You’re one of ${n} new shoppers who found ${store} this year.`,
    newJoined: (year: number) => `new shoppers joined in ${year}`,
    brand: (brand: string) => `shoppers picked ${brand} this year, just like you.`,
    city: (city: string) => `orders went to ${city} this year. Yours was one.`,
  },
  share: {
    title: 'Share your recap',
    story: 'Story',
    square: 'Square',
    firstName: 'Show my first name',
    shareNow: 'Share',
    save: 'Save image',
    copyLink: 'Copy store link',
    whatsapp: 'WhatsApp',
    copied: 'Link copied',
    close: 'Close',
    making: 'Making your card…',
    failed: 'Could not make the card. Try again.',
    fileName: (year: number) => `my-${year}-recap.png`,
    shareText: (store: string) => `My year with ${store}.`,
  },
  card: {
    eyebrow: (year: number) => `MY ${year} IN GEAR`,
    eyebrowSquare: (year: number) => `MY ${year}`,
    headline: (name: string | null) => (name ? `${name}’s year,` : 'My year,'),
    headline2: 'one great setup.',
    orders: (n: number) => (n === 1 ? 'order' : 'orders'),
    items: (n: number) => (n === 1 ? 'item' : 'items'),
    topLabel: 'of shoppers',
    top: (p: number) => `Top ${p}%`,
    squareLine: (orders: number, items: number) => [
      `${orders} ${orders === 1 ? 'order' : 'orders'}.`,
      `${items} ${items === 1 ? 'item' : 'items'}.`,
    ],
    fan: (brand: string) => `${brand} fan`,
    getYours: 'Get yours →',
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
