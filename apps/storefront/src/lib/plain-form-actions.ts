import 'server-only'

import { rememberOrderPage } from './order-view-cookie'
import { sameOriginForm } from './same-origin-form'
import { type RustThemeAction, themeActionFromRust } from './storefront-rs/theme'
import {
  findReturnsOrder,
  leaveReturnsOrder,
  resendReturnsCode,
  verifyReturnsCode,
} from './returns-steps'
import {
  answerCod,
  changeSubscription,
  confirmNewsletter,
  findTrackedOrder,
  stopReviewEmails,
} from './token-page-answers'

/*
 * Plain POST twins of the server actions behind the emailed-link pages, track order and the
 * first two steps of "Return or claim", under `/theme-actions/<name>`. A page drawn without React
 * (storefront-rs) cannot post to a Next server action (its bound arguments are sealed with the
 * Next build's key), so it posts an ordinary HTML form here. Each name runs the SAME function the
 * server action runs (`token-page-answers.ts`, `returns-steps.ts`): the same token checks, rate
 * limits and store from the hostname. A plain form gets a 303 to the page to show next; a script
 * that sends `accept: application/json` gets `{ location }` (and the step's state) instead.
 * Form contracts: docs/handoff/changes/2026-12-31-plain-form-actions.md.
 */

export const PLAIN_FORM_ACTIONS = new Set([
  'cod-answer',
  'newsletter-confirm',
  'unsubscribe',
  'resubscribe',
  'review-stop',
  'track-order',
  'returns-find',
  'returns-resend',
  'returns-verify',
  'returns-leave',
])

/** The plain actions the Rust server also does while `STOREFRONT_RS_ACTIONS` names `theme`. */
const RUST_PLAIN: Record<string, RustThemeAction | undefined> = {
  'review-stop': 'theme/review-stop',
  unsubscribe: 'theme/unsubscribe',
  resubscribe: 'theme/resubscribe',
  'track-order': 'theme/track-order',
  // Confirm only; Rust hands a cancel back (it cancels the order).
  'cod-answer': 'theme/cod-answer',
}

/** Tokens are short signed strings; anything longer is not one of ours. */
const MAX_FIELD = 512

const wantsJson = (req: Request) => (req.headers.get('accept') ?? '').includes('application/json')

/** 303 to `location` for a plain form; `{ location, ...extra }` for a script. */
function go(req: Request, location: string, extra: Record<string, unknown> = {}): Response {
  if (wantsJson(req)) return Response.json({ location, ...extra })
  return new Response(null, { status: 303, headers: { location } })
}

const field = (form: FormData, name: string): string => {
  const v = form.get(name)
  return typeof v === 'string' ? v.slice(0, MAX_FIELD) : ''
}

/** The plain twin of one server action, or null when `action` is not one of them. */
export async function plainFormAction(req: Request, action: string): Promise<Response | null> {
  if (!PLAIN_FORM_ACTIONS.has(action)) return null
  if (!sameOriginForm(req)) return new Response('Forbidden', { status: 403 })
  // `STOREFRONT_RS_ACTIONS=theme`: the Rust server stops review emails (`storefront-rs`
  // `actions/theme_forms.rs`, the same as `stopReviewEmails`); null means Next does it here.
  // Likewise the unsubscribe page's buttons, the track-order form and the COD confirm button
  // (`actions/theme_links.rs`, the same as `changeSubscription`, `findTrackedOrder` +
  // `rememberOrderPage` and `answerCod`).
  const rustName = RUST_PLAIN[action]
  if (rustName) {
    const rust = await themeActionFromRust(req, rustName)
    if (rust) return rust
  }
  const form = (await req.formData().catch(() => null)) ?? new FormData()
  const token = field(form, 'token')

  switch (action) {
    case 'cod-answer': {
      const answer = field(form, 'answer')
      if (answer !== 'confirm' && answer !== 'cancel') {
        return new Response('Choose confirm or cancel', { status: 422 })
      }
      return go(req, await answerCod(token, answer))
    }
    case 'newsletter-confirm':
      return go(req, await confirmNewsletter(token))
    case 'unsubscribe':
    case 'resubscribe':
      return go(req, await changeSubscription(token, action))
    case 'review-stop':
      return go(req, await stopReviewEmails(token))
    case 'track-order': {
      const found = await findTrackedOrder(form)
      if ('status' in found) {
        return go(req, `/track-order?error=${found.status}`, { status: found.status })
      }
      // As the server action: the token goes into the order page's cookie, not the address bar.
      const swap = await rememberOrderPage(found.href)
      return go(req, swap ? swap.location : found.href)
    }
    case 'returns-find': {
      const found = await findReturnsOrder(form)
      if ('owned' in found) return go(req, `/returns?order=${found.owned}`)
      if (found.status === 'sent') return go(req, '/returns?step=code', found)
      return go(req, `/returns?error=${found.status}`, { status: found.status })
    }
    case 'returns-resend': {
      const refused = await resendReturnsCode()
      if (!refused) return go(req, '/returns?step=code', { ok: true })
      return go(req, `/returns?step=code&error=${refused}`, { error: refused })
    }
    case 'returns-verify': {
      const refused = await verifyReturnsCode(field(form, 'code'))
      if (!refused) return go(req, '/returns', { ok: true })
      return go(req, `/returns?step=code&error=${refused}`, { error: refused })
    }
    default:
      await leaveReturnsOrder()
      return go(req, '/returns')
  }
}
