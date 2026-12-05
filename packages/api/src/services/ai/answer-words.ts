/**
 * Ready-made comparison and rate words for the AI tools' facts, so the model copies them and
 * never does arithmetic (Ask AI audit, 5 Dec: it subtracted and divided by itself and got
 * profit and change wrong). Pure.
 */

/** "up ₹5,000 (12%)", "down 3 (20%)", "no change", or "up ₹5,000 (nothing the time before)". */
export function changeText(now: number, before: number, format: (n: number) => string): string {
  const diff = now - before
  if (diff === 0) return 'no change'
  const word = diff > 0 ? 'up' : 'down'
  const amount = format(Math.abs(diff))
  if (before <= 0) return `${word} ${amount} (nothing the time before)`
  const pct = Math.round((Math.abs(diff) / before) * 100)
  return `${word} ${amount} (${pct === 0 ? 'under 1' : pct}%)`
}

/** A share as words: "16.3% (52 of 320)", or "no orders" when there is nothing to divide by. */
export function rateText(part: number, whole: number, of = ''): string {
  if (whole <= 0) return `none (no ${of || 'orders'})`
  const pct = (part / whole) * 100
  const shown = pct === 0 ? '0' : pct < 0.1 ? 'under 0.1' : pct.toFixed(1).replace(/\.0$/, '')
  return `${shown}% (${num(part)} of ${num(whole)}${of ? ` ${of}` : ''})`
}

/** Indian digit grouping for counts: 1,23,456. */
export const num = (n: number): string => n.toLocaleString('en-IN')
