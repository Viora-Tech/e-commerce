/*
 * Dates and money on the Year recap page. Plain `Intl`, no shared packages: the slides run in
 * the browser too. Days come already in store time (yyyy-mm-dd), so they are read as UTC.
 */
const dayFormat = new Intl.DateTimeFormat('en-IN', {
  day: 'numeric',
  month: 'short',
  timeZone: 'UTC',
})
const dayYearFormat = new Intl.DateTimeFormat('en-IN', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  timeZone: 'UTC',
})
const monthFormat = new Intl.DateTimeFormat('en-IN', { month: 'short', timeZone: 'UTC' })
const rupees = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  maximumFractionDigits: 0,
})

/** "14 Mar" (or "14 Mar 2027" with the year) for a yyyy-mm-dd day. */
export const recapDay = (day: string, withYear = false): string =>
  (withYear ? dayYearFormat : dayFormat).format(new Date(`${day}T12:00:00Z`))

/** "Mar" and "2025" for a yyyy-mm month. */
export function recapMonth(month: string): { short: string; year: string } {
  const [y = '', m = '01'] = month.split('-')
  return { short: monthFormat.format(new Date(`${y}-${m}-15T12:00:00Z`)), year: y }
}

/** Shop money in whole rupees ("₹2,340"). */
export const recapMoney = (paise: number): string => rupees.format(Math.round(paise / 100))

/**
 * A product photo at a sensible size. Photos imported from Shopify can be 20 MB originals; their
 * CDN returns a smaller copy for `width`. Other addresses are left as they are.
 */
export function recapImage(url: string, width = 900): string {
  try {
    const u = new URL(url)
    if (u.hostname === 'cdn.shopify.com') u.searchParams.set('width', String(width))
    return u.toString()
  } catch {
    return url
  }
}
