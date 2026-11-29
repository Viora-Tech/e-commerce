/** SOURCE OF TRUTH: Social posting automation rules — WHAT: the automation settings a merchant saves (accounts and networks, delay, days, window, source, caps, caption style), which accounts a post goes to, whether a new product is auto-posted, and when the weekly routine posts / WHY: pure rules the hook, the routine sweep and their tests share; never sold out, never the same product twice within `noRepeatDays` */
import { z } from 'zod'
import {
  bestSlots,
  localDay,
  parseClock,
  pickMinutes,
  slotsInWindow,
  startOfLocalDay,
  zonedInstant,
} from './best-time'
import { CaptionStyleSchema } from './caption-template'
import { networkBlocker } from './connectors'
import type { SocialMessageCode } from './copy'
import { SOCIAL_NETWORKS, type SocialMedia, type SocialNetwork } from './schema'

const Clock = z.string().regex(/^([01]?\d|2[0-3]):[0-5]\d$/, 'Use HH:MM')

/** Default routine days: Tuesday, Thursday and Saturday (three posts a week). */
export const DEFAULT_ROUTINE_DAYS = [2, 4, 6]
/** Default for "never post the same product again within". */
export const DEFAULT_NO_REPEAT_DAYS = 30
/** Default cap of automatic new-product posts per day (plan, risks: imports and bulk edits). */
export const DEFAULT_NEW_PRODUCT_DAILY_CAP = 5
/** The routine never posts more than this per day, whatever is saved. */
export const ROUTINE_MAX_PER_DAY = 3

/** What the merchant saves for one automation (API input; the UI comes later). */
export const AutomationInputSchema = z
  .object({
    kind: z.enum(['new_product', 'routine']),
    enabled: z.boolean().default(false),
    /** Chosen accounts. Empty: every connected account of `networks`. */
    accountIds: z.array(z.uuid()).max(20).default([]),
    /** Chosen networks. Empty with no accounts: nothing is posted. */
    networks: z.array(z.enum(SOCIAL_NETWORKS)).max(SOCIAL_NETWORKS.length).default([]),
    approveFirst: z.boolean().default(false),
    /** New product: minutes after it goes live, so a typo can be fixed first. */
    delayMinutes: z
      .number()
      .int()
      .min(0)
      .max(7 * 24 * 60)
      .default(30),
    /** Routine: days of the week, 0 = Sunday. */
    days: z.array(z.number().int().min(0).max(6)).max(7).default(DEFAULT_ROUTINE_DAYS),
    windowFrom: Clock.default('11:00'),
    windowTo: Clock.default('21:00'),
    productSource: z.enum(['newest', 'collection', 'random']).default('newest'),
    collectionId: z.uuid().nullable().default(null),
    skipSoldOut: z.boolean().default(true),
    noRepeatDays: z.number().int().min(0).max(365).default(DEFAULT_NO_REPEAT_DAYS),
    /** New product: the most automatic posts a day. Routine: posts on each chosen day. */
    postsPerDay: z.number().int().min(1).max(20).optional(),
    captionStyle: CaptionStyleSchema.partial().default({}),
  })
  .refine((a) => (parseClock(a.windowFrom) ?? 0) < (parseClock(a.windowTo) ?? 0), {
    message: 'The window must end after it starts',
    path: ['windowTo'],
  })
  .refine((a) => a.productSource !== 'collection' || a.collectionId !== null, {
    message: 'Pick a collection',
    path: ['collectionId'],
  })
export type AutomationInput = z.input<typeof AutomationInputSchema>

/** `postsPerDay` default and cap per kind. */
export function postsPerDayFor(kind: 'new_product' | 'routine', saved: number | undefined) {
  if (kind === 'routine') return Math.min(saved ?? 1, ROUTINE_MAX_PER_DAY)
  return saved ?? DEFAULT_NEW_PRODUCT_DAILY_CAP
}

/** Posts a routine makes in a week. */
export const routinePostsPerWeek = (a: { days: readonly number[]; postsPerDay: number }) =>
  new Set(a.days).size * Math.min(a.postsPerDay, ROUTINE_MAX_PER_DAY)

export type AccountChoice = { id: string; network: SocialNetwork; status: string }

/**
 * The accounts an automation's post goes to: the chosen accounts that are still connected
 * (and of a chosen network, when networks are set), or every connected account of the chosen
 * networks when no account is picked; then only networks that can take these media now.
 */
export function automationAccounts(
  automation: { accountIds: readonly string[]; networks: readonly SocialNetwork[] },
  accounts: readonly AccountChoice[],
  media: readonly Pick<SocialMedia, 'kind'>[],
): AccountChoice[] {
  const connected = accounts.filter((a) => a.status === 'connected')
  const byNetwork = (a: AccountChoice) =>
    !automation.networks.length || automation.networks.includes(a.network)
  const chosen = automation.accountIds.length
    ? connected.filter((a) => automation.accountIds.includes(a.id) && byNetwork(a))
    : automation.networks.length
      ? connected.filter(byNetwork)
      : []
  return chosen.filter((a) => networkBlocker(a.network, media) === null)
}

/** Whether the product was posted within `noRepeatDays` of `now` (0 turns the rule off). */
export function postedRecently(lastPostedAt: Date | null, noRepeatDays: number, now: Date) {
  if (!lastPostedAt || noRepeatDays <= 0) return false
  return now.getTime() - lastPostedAt.getTime() < noRepeatDays * 24 * 60 * 60_000
}

/**
 * Why a newly published product is not auto-posted, or null to post it. `unpostable` is the
 * product check (`unpostableReason`, sold out only when the automation skips sold out).
 */
export function newProductSkipReason(input: {
  unpostable: SocialMessageCode | null
  lastPostedAt: Date | null
  noRepeatDays: number
  postedToday: number
  dailyCap: number
  accounts: number
  now: Date
}): SocialMessageCode | null {
  if (input.unpostable) return input.unpostable
  if (postedRecently(input.lastPostedAt, input.noRepeatDays, input.now)) return 'reposted_recently'
  if (input.postedToday >= input.dailyCap) return 'daily_cap'
  if (input.accounts === 0) return 'account_removed'
  return null
}

/**
 * When a new product's post goes out: `delayMinutes` after now, moved into the automation's
 * window (the next day's opening when it is past the window).
 */
export function newProductDueAt(
  now: Date,
  delayMinutes: number,
  window: { from: string; to: string },
  timeZone: string,
): Date {
  const due = new Date(now.getTime() + delayMinutes * 60_000)
  const from = parseClock(window.from) ?? 0
  const to = parseClock(window.to) ?? 24 * 60
  const local = localDay(due, timeZone)
  if (local.minute >= from && local.minute < to) return due
  const dayOffset = local.minute < from ? 0 : 1
  const day = localDay(startOfLocalDay(due, timeZone, dayOffset), timeZone)
  return zonedInstant(day, from, timeZone)
}

export type RoutineDayPlan = {
  /** Post times for this run, in the future, sorted. */
  times: Date[]
  /** When the routine runs next: just after local midnight of the next chosen day. */
  nextRunAt: Date | null
}

/** Minutes after local midnight the routine wakes for a day (plans that day's posts). */
const WAKE_MINUTE = 5

/**
 * One routine run at `now`: if today is a chosen day, `postsPerDay` times inside the best
 * slots for its networks within the window (only ones still ahead, at least `leadMinutes` from
 * now); and the next run. No days chosen: no posts and no next run.
 */
export function planRoutineDay(
  routine: {
    days: readonly number[]
    windowFrom: string
    windowTo: string
    postsPerDay: number
    networks: readonly SocialNetwork[]
  },
  now: Date,
  timeZone: string,
  rand: () => number = Math.random,
  leadMinutes = 10,
): RoutineDayPlan {
  const days = new Set(routine.days)
  if (!days.size) return { times: [], nextRunAt: null }
  const today = localDay(now, timeZone)
  const times: Date[] = []
  if (days.has(today.weekday)) {
    const window = {
      from: parseClock(routine.windowFrom) ?? 0,
      to: parseClock(routine.windowTo) ?? 24 * 60,
    }
    const slots = slotsInWindow(bestSlots(routine.networks, today.weekday), window)
      .map((s) => ({ from: Math.max(s.from, today.minute + leadMinutes), to: s.to }))
      .filter((s) => s.to > s.from)
    const count = Math.min(routine.postsPerDay, ROUTINE_MAX_PER_DAY)
    for (const minute of pickMinutes(slots, count, rand)) {
      times.push(zonedInstant(today, minute, timeZone))
    }
  }
  let nextRunAt: Date | null = null
  for (let ahead = 1; ahead <= 7 && !nextRunAt; ahead++) {
    const start = startOfLocalDay(now, timeZone, ahead)
    if (days.has(localDay(start, timeZone).weekday)) {
      nextRunAt = new Date(start.getTime() + WAKE_MINUTE * 60_000)
    }
  }
  return { times, nextRunAt }
}
