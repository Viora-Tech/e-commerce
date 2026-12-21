import { type Currency, minorDigits } from '@commerce/money'

const ONES = [
  '',
  'One',
  'Two',
  'Three',
  'Four',
  'Five',
  'Six',
  'Seven',
  'Eight',
  'Nine',
  'Ten',
  'Eleven',
  'Twelve',
  'Thirteen',
  'Fourteen',
  'Fifteen',
  'Sixteen',
  'Seventeen',
  'Eighteen',
  'Nineteen',
]
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety']

/** 0 to 99. */
function twoDigits(n: number): string {
  if (n < 20) return ONES[n] ?? ''
  const tens = TENS[Math.floor(n / 10)] ?? ''
  const ones = ONES[n % 10] ?? ''
  return ones ? `${tens} ${ones}` : tens
}

/** 0 to 999. */
function threeDigits(n: number): string {
  const hundreds = Math.floor(n / 100)
  const rest = n % 100
  const parts = []
  if (hundreds) parts.push(`${ONES[hundreds]} Hundred`)
  if (rest) parts.push(twoDigits(rest))
  return parts.join(' ')
}

/**
 * Whole number in the Indian system: crore, lakh, thousand, hundred.
 * Past 99 crore the crore count itself is spelled the same way, so
 * 1,00,00,00,000 reads "One Hundred Crore".
 */
export function indianNumberInWords(n: number): string {
  const value = Math.floor(Math.abs(n))
  if (value === 0) return 'Zero'
  const crore = Math.floor(value / 1_00_00_000)
  const lakh = Math.floor((value % 1_00_00_000) / 1_00_000)
  const thousand = Math.floor((value % 1_00_000) / 1_000)
  const rest = value % 1_000
  const parts = []
  if (crore) parts.push(`${indianNumberInWords(crore)} Crore`)
  if (lakh) parts.push(`${twoDigits(lakh)} Lakh`)
  if (thousand) parts.push(`${twoDigits(thousand)} Thousand`)
  if (rest) parts.push(threeDigits(rest))
  return parts.join(' ')
}

/** Whole number in the international system: "One Million Two Hundred Thousand Five". */
function internationalNumberInWords(n: number): string {
  const value = Math.floor(Math.abs(n))
  if (value === 0) return 'Zero'
  const parts = []
  let rest = value
  for (const [size, word] of [
    [1e12, 'Trillion'],
    [1e9, 'Billion'],
    [1e6, 'Million'],
    [1e3, 'Thousand'],
  ] as const) {
    const count = Math.floor(rest / size)
    if (count) parts.push(`${threeDigits(count)} ${word}`)
    rest %= size
  }
  if (rest) parts.push(threeDigits(rest))
  return parts.join(' ')
}

/** What each currency and its minor unit are called on an invoice. Yen has no minor unit. */
const CURRENCY_WORDS: Record<Exclude<Currency, 'INR'>, { major: string; minor: string }> = {
  GBP: { major: 'Pounds Sterling', minor: 'Pence' },
  USD: { major: 'US Dollars', minor: 'Cents' },
  EUR: { major: 'Euros', minor: 'Cents' },
  AED: { major: 'UAE Dirhams', minor: 'Fils' },
  SAR: { major: 'Saudi Riyals', minor: 'Halalas' },
  QAR: { major: 'Qatari Riyals', minor: 'Dirhams' },
  KWD: { major: 'Kuwaiti Dinars', minor: 'Fils' },
  OMR: { major: 'Omani Rials', minor: 'Baisa' },
  BHD: { major: 'Bahraini Dinars', minor: 'Fils' },
  SGD: { major: 'Singapore Dollars', minor: 'Cents' },
  AUD: { major: 'Australian Dollars', minor: 'Cents' },
  CAD: { major: 'Canadian Dollars', minor: 'Cents' },
  MYR: { major: 'Malaysian Ringgit', minor: 'Sen' },
  NPR: { major: 'Nepalese Rupees', minor: 'Paisa' },
  LKR: { major: 'Sri Lankan Rupees', minor: 'Cents' },
  BDT: { major: 'Bangladeshi Taka', minor: 'Poisha' },
  JPY: { major: 'Japanese Yen', minor: '' },
  CHF: { major: 'Swiss Francs', minor: 'Rappen' },
  NZD: { major: 'New Zealand Dollars', minor: 'Cents' },
  HKD: { major: 'Hong Kong Dollars', minor: 'Cents' },
  ZAR: { major: 'South African Rand', minor: 'Cents' },
}

/** "Pounds Sterling One Hundred Twenty Two and Ninety Nine Pence Only". */
export function currencyAmountInWords(minor: number, currency: Currency): string {
  if (currency === 'INR') return amountInWords(minor)
  const names = CURRENCY_WORDS[currency]
  const unit = 10 ** minorDigits(currency)
  const value = Math.abs(minor)
  const major = `${names.major} ${internationalNumberInWords(Math.floor(value / unit))}`
  const fraction = value % unit
  return fraction ? `${major} and ${threeDigits(fraction)} ${names.minor} Only` : `${major} Only`
}

/** "Rupees One Lakh Twenty Three Thousand Four Hundred Fifty Six and Seventy Eight Paise Only". */
export function amountInWords(paise: number): string {
  const whole = Math.floor(Math.abs(paise) / 100)
  const fraction = Math.abs(paise) % 100
  const rupees = `Rupees ${indianNumberInWords(whole)}`
  return fraction ? `${rupees} and ${twoDigits(fraction)} Paise Only` : `${rupees} Only`
}
