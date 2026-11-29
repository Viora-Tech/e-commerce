/** SOURCE OF TRUTH: Social posting best times — WHAT: the default posting slots per network and weekday in the store's time zone (IST for most), wall-clock helpers for a time zone, and picking post times inside a day / WHY: the weekly routine and "best time" in the composer post when followers are around, without looking robotic */
import type { SocialNetwork } from './schema'

/** Minutes after local midnight. */
export type Slot = { from: number; to: number }

const hm = (h: number, m = 0) => h * 60 + m

/**
 * Default slots (plan, section 9). Instagram: weekdays 11:00–13:00 and 19:00–21:00; Facebook:
 * 12:00–14:00 and 20:00–21:30; weekends later for both. X and YouTube are starting guesses
 * until their own research lands: X mornings and early evenings, YouTube evenings.
 */
const WEEKDAY: Record<SocialNetwork, Slot[]> = {
  instagram: [
    { from: hm(11), to: hm(13) },
    { from: hm(19), to: hm(21) },
  ],
  facebook: [
    { from: hm(12), to: hm(14) },
    { from: hm(20), to: hm(21, 30) },
  ],
  x: [
    { from: hm(9), to: hm(11) },
    { from: hm(18), to: hm(20) },
  ],
  youtube: [{ from: hm(17), to: hm(20) }],
}
const WEEKEND: Slot[] = [
  { from: hm(11), to: hm(12, 30) },
  { from: hm(20), to: hm(22) },
]

/** The network whose slots lead when a post goes to several. */
const LEAD: SocialNetwork[] = ['instagram', 'facebook', 'x', 'youtube']

/** Best slots for a weekday (0 = Sunday) for these networks. */
export function bestSlots(networks: readonly SocialNetwork[], weekday: number): Slot[] {
  const lead = LEAD.find((n) => networks.includes(n)) ?? 'instagram'
  if (lead === 'youtube') return WEEKDAY.youtube
  return weekday === 0 || weekday === 6 ? WEEKEND : WEEKDAY[lead]
}

/** `HH:MM` to minutes after midnight; null when malformed. */
export function parseClock(value: string): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(value.trim())
  if (!m) return null
  const h = Number(m[1])
  const min = Number(m[2])
  return h < 24 && min < 60 ? hm(h, min) : null
}

export type LocalDay = { year: number; month: number; day: number; weekday: number; minute: number }

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

/** The wall-clock date, weekday and minute of `at` in `timeZone`. */
export function localDay(at: Date, timeZone: string): LocalDay {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    weekday: 'short',
    hour: 'numeric',
    minute: 'numeric',
    hourCycle: 'h23',
  }).formatToParts(at)
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '0'
  return {
    year: Number(get('year')),
    month: Number(get('month')),
    day: Number(get('day')),
    weekday: WEEKDAYS.indexOf(get('weekday')),
    minute: hm(Number(get('hour')), Number(get('minute'))),
  }
}

/** The instant that is `minute` after local midnight of the given date in `timeZone`. */
export function zonedInstant(
  day: Pick<LocalDay, 'year' | 'month' | 'day'>,
  minute: number,
  timeZone: string,
): Date {
  const guess = Date.UTC(day.year, day.month - 1, day.day, 0, minute)
  // Two passes settle the zone's offset, also across a daylight-saving change.
  let at = guess
  for (let i = 0; i < 2; i++) {
    const seen = localDay(new Date(at), timeZone)
    const seenUtc = Date.UTC(seen.year, seen.month - 1, seen.day, 0, seen.minute)
    at += guess - seenUtc
  }
  return new Date(at)
}

/** Local midnight `days` after the date of `at`, as an instant. */
export function startOfLocalDay(at: Date, timeZone: string, days = 0): Date {
  const d = localDay(at, timeZone)
  const shifted = new Date(Date.UTC(d.year, d.month - 1, d.day + days))
  return zonedInstant(
    { year: shifted.getUTCFullYear(), month: shifted.getUTCMonth() + 1, day: shifted.getUTCDate() },
    0,
    timeZone,
  )
}

/** The parts of `slots` inside the window; the window itself when none overlap. */
export function slotsInWindow(slots: readonly Slot[], window: Slot): Slot[] {
  const inside = slots
    .map((s) => ({ from: Math.max(s.from, window.from), to: Math.min(s.to, window.to) }))
    .filter((s) => s.to > s.from)
  return inside.length ? inside : window.to > window.from ? [window] : []
}

/** Posts on one account stay at least this far apart where the day allows. */
export const MIN_GAP_MINUTES = 120

/**
 * `count` minutes of the day for posts, each at a random minute inside a slot (so posts do
 * not look robotic), spread over the slots in turn, sorted, and two hours apart; a post the
 * slots leave no room for is dropped. `rand` returns [0, 1).
 */
export function pickMinutes(slots: readonly Slot[], count: number, rand: () => number): number[] {
  if (!slots.length || count <= 0) return []
  const picked: number[] = []
  for (let i = 0; i < count; i++) {
    const slot = slots[i % slots.length] as Slot
    const tooClose = (m: number) => picked.some((p) => Math.abs(p - m) < MIN_GAP_MINUTES)
    let minute = slot.from + Math.floor(rand() * (slot.to - slot.from))
    for (let tries = 0; tries < 8 && tooClose(minute); tries++) {
      minute = slot.from + Math.floor(rand() * (slot.to - slot.from))
    }
    // No room left two hours from the others: one post fewer today, never two at once.
    if (!tooClose(minute)) picked.push(minute)
  }
  return picked.sort((a, b) => a - b)
}
