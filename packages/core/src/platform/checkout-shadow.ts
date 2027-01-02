/** SOURCE OF TRUTH: platform console checkout shadow — WHAT: the storefront's Rust checkout shadow rows in `rust_handback` grouped per step (same / differs / not compared / no answer, today and 7 days, top differences) / WHY: the owner checks that Rust agrees with Next before Rust takes payments; pure so the admin can import it without the database driver (`@commerce/core/platform`) */

/**
 * The shadow's paths (service `storefront-rs`): a step's tally (`page-plan`, `place-order`,
 * `pay-plan:retry`, ...) or one of its difference rows (`<tally>:<field>`). `place` (Rust really
 * placing, place-rule.ts) is not a shadow. api-rs platform_rs.rs holds the same pattern.
 */
export const CHECKOUT_SHADOW_PATHS =
  '^((start|return|recover|back|page|place)-plan|place-order|pay-plan:[a-z-]+)(:|$)'

const TALLY = /^((start|return|recover|back|page|place)-plan|place-order|pay-plan:[a-z-]+)$/

/** One grouped row as `platform.checkoutShadow` answers it. */
export type CheckoutShadowRow = {
  path: string
  reason: string
  /** Hits today (India day). */
  today: number
  /** Hits over the last 7 days, today included. */
  week: number
  lastAt: Date | string | null
}

/**
 * How a tally row's reason reads:
 * - `same`: Rust's answer matched Next's (`same`, `same:<outcome>`);
 * - `differs`: it did not (`differs`, `differs:<outcome>`; the fields are in the detail rows);
 * - `skipped`: nothing to compare by design (`raced`, `rate-limited`, `confirm-failed`, `asked`,
 *   `ts-error`);
 * - `noAnswer`: Rust handed back or the compare could not run (`timeout`, `unreachable`,
 *   `status-<n>`, `answer not JSON`, `order not found`, a Rust fallback reason, ...).
 */
export type CheckoutShadowVerdict = 'same' | 'differs' | 'skipped' | 'noAnswer'

const SKIPPED = new Set(['raced', 'rate-limited', 'confirm-failed', 'asked', 'ts-error'])

export function shadowVerdict(reason: string): CheckoutShadowVerdict {
  if (reason === 'same' || reason.startsWith('same:')) return 'same'
  if (reason === 'differs' || reason.startsWith('differs:')) return 'differs'
  if (SKIPPED.has(reason)) return 'skipped'
  return 'noAnswer'
}

export type CheckoutShadowCounts = Record<CheckoutShadowVerdict, number>

export type CheckoutShadowDiff = {
  /** The field that differed (`money.totalPaise`, `location`, `html`, ...). */
  field: string
  /** `ts=... rs=...` as logged. */
  reason: string
  week: number
  lastAt: Date | null
}

export type CheckoutShadowStep = {
  /** The tally path (`page-plan`, `pay-plan:retry`, ...). */
  path: string
  /** The Rust checkout plan's step number. */
  step: string
  today: CheckoutShadowCounts
  week: CheckoutShadowCounts
  lastAt: Date | null
  /** Busiest differences over the 7 days, at most `TOP_DIFFS`. */
  topDiffs: CheckoutShadowDiff[]
  /** Busiest reasons Rust gave no comparable answer, at most `TOP_DIFFS`. */
  noAnswer: { reason: string; week: number }[]
}

/** Differences and no-answer reasons kept per step. */
export const TOP_DIFFS = 5

/** The step of the Rust checkout plan each tally belongs to, in the order the page lists them. */
function stepOf(tally: string): string {
  if (tally.startsWith('pay-plan:')) return '8'
  if (tally === 'place-plan') return '3'
  if (tally === 'page-plan') return '10'
  if (tally === 'place-order') return '11'
  return '9'
}

const STEP_ORDER = ['place-plan', 'start-plan', 'return-plan', 'recover-plan', 'back-plan']

function sortKey(s: CheckoutShadowStep): string {
  const n = Number(s.step)
  const within = STEP_ORDER.indexOf(s.path)
  return `${String(n).padStart(2, '0')} ${String(within < 0 ? 9 : within)} ${s.path}`
}

/** `pay-plan:retry:status` is `pay-plan:retry` + `status`; `page-plan:html` is `page-plan` + `html`. */
export function splitShadowPath(path: string): { tally: string; field: string | null } | null {
  if (TALLY.test(path)) return { tally: path, field: null }
  const parts = path.split(':')
  const cut = path.startsWith('pay-plan:') ? 2 : 1
  const tally = parts.slice(0, cut).join(':')
  const field = parts.slice(cut).join(':')
  if (!TALLY.test(tally) || !field) return null
  return { tally, field }
}

const zero = (): CheckoutShadowCounts => ({ same: 0, differs: 0, skipped: 0, noAnswer: 0 })

const toDate = (v: Date | string | null): Date | null => (v === null ? null : new Date(v))

const later = (a: Date | null, b: Date | null): Date | null => (a && b ? (a > b ? a : b) : (a ?? b))

/** Rows into one entry per step, in plan order. Rows outside the shadow are ignored. */
export function summarizeCheckoutShadow(rows: CheckoutShadowRow[]): CheckoutShadowStep[] {
  const steps = new Map<string, CheckoutShadowStep>()
  const get = (tally: string) => {
    let s = steps.get(tally)
    if (!s) {
      s = {
        path: tally,
        step: stepOf(tally),
        today: zero(),
        week: zero(),
        lastAt: null,
        topDiffs: [],
        noAnswer: [],
      }
      steps.set(tally, s)
    }
    return s
  }
  for (const r of rows) {
    const split = splitShadowPath(r.path)
    if (!split) continue
    const s = get(split.tally)
    const at = toDate(r.lastAt)
    if (split.field !== null) {
      s.topDiffs.push({ field: split.field, reason: r.reason, week: r.week, lastAt: at })
      continue
    }
    const v = shadowVerdict(r.reason)
    s.today[v] += r.today
    s.week[v] += r.week
    s.lastAt = later(s.lastAt, at)
    if (v === 'noAnswer') s.noAnswer.push({ reason: r.reason, week: r.week })
  }
  for (const s of steps.values()) {
    s.topDiffs = s.topDiffs.sort((a, b) => b.week - a.week).slice(0, TOP_DIFFS)
    s.noAnswer = s.noAnswer.sort((a, b) => b.week - a.week).slice(0, TOP_DIFFS)
  }
  return [...steps.values()].sort((a, b) => sortKey(a).localeCompare(sortKey(b)))
}

/** Share of compared checks that matched, 0 to 100; null when nothing was compared. */
export function agreementPercent(c: CheckoutShadowCounts): number | null {
  const compared = c.same + c.differs
  return compared === 0 ? null : Math.floor((c.same / compared) * 1000) / 10
}
