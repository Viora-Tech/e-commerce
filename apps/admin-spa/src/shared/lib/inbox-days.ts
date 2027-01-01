/** The Inbox home's Metrics periods, in days (Today, 7, 30, 90, a year). */
const PERIODS = [1, 7, 30, 90, 365]

/** `?days=` as one of the periods; 30 by default. */
export function inboxDays(value: string | string[] | undefined): number {
  const asked = Number(value)
  return PERIODS.includes(asked) ? asked : 30
}
