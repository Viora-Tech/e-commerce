import 'server-only'

import { revalidatePath } from 'next/cache'
import {
  defaultShopperAddress,
  deleteShopperAddress,
  saveShopperAddress,
  saveShopperBirthday,
  saveShopperProfile,
} from './account-answers'
import { answerOfferAction } from './aftercare-actions'
import { sendClaimMessageAction } from './claim-message-actions'
import { currentCustomer } from './customer-session'
import {
  confirmDeletionAction,
  requestDataCopyAction,
  requestDeletionCodeAction,
} from './privacy-actions'
import { sameOriginForm } from './same-origin-form'
import { accountActionFromRust } from './storefront-rs/account'

/*
 * Plain POST twins of the account pages' server actions, under `/theme-actions/<name>`, for the
 * account pages the Rust storefront draws (a page drawn without React cannot post to a server
 * action). Each runs the same function the server action runs (`account-answers.ts`) for the
 * session's shopper and the store from the hostname. A plain form gets a 303 to the page to show
 * next; a script that sends `accept: application/json` gets `{ location, ok, errors? }`.
 * While `STOREFRONT_RS_ACTIONS` names `account`, the Rust server is asked first
 * (`storefront-rs` `actions/account.rs`, the same answers); Next does it when Rust hands it back.
 *
 * Form contracts: docs/handoff/changes/2027-01-01-rust-account-2.md.
 */

export const ACCOUNT_FORM_ACTIONS = new Set(['address-save', 'address-delete', 'address-default'])

/**
 * The account pages' script-only twins (JSON answers, no plain-form 303): the Points page's
 * birthday card, the Profile form, the "Your data" page's buttons and the request page's offer
 * answer and claim message. Next does them; the Rust server is not asked.
 */
export const ACCOUNT_JSON_ACTIONS = new Set([
  'birthday-save',
  'profile-save',
  'data-copy',
  'delete-code',
  'delete-confirm',
  'offer-answer',
  'claim-message',
])

/** The request page's actions: the server actions themselves, called as they are. */
const REQUEST_ACTIONS = new Set(['offer-answer', 'claim-message'])

/** The "Your data" page's actions: the server actions themselves, called as they are. */
const PRIVACY_ACTIONS = new Set(['data-copy', 'delete-code', 'delete-confirm'])

/**
 * Where a server action's `redirect()` was sending the browser (its `NEXT_REDIRECT;type;url;status;`
 * digest), or null for any other error.
 */
function redirectTarget(err: unknown): string | null {
  const digest = (err as { digest?: unknown } | null)?.digest
  if (typeof digest !== 'string' || !digest.startsWith('NEXT_REDIRECT;')) return null
  return digest.split(';').slice(2, -2).join(';') || null
}

/**
 * One of the "Your data" page's server actions, its answer as JSON; where its `redirect()` goes as
 * `{ location }` (signed out: sign in; an account deletion confirmed: `/account/deleted`, after
 * the action has signed the shopper out).
 */
async function privacyJson(action: string, form: FormData): Promise<Response> {
  try {
    if (action === 'data-copy') return Response.json(await requestDataCopyAction())
    if (action === 'delete-code') return Response.json(await requestDeletionCodeAction())
    return Response.json(
      (await confirmDeletionAction(field(form, 'code'), field(form, 'note'))) ?? {},
    )
  } catch (err) {
    const to = redirectTarget(err)
    if (!to) throw err
    return Response.json({ location: to })
  }
}

/**
 * One of the request page's server actions (`OfferAnswer`'s yes or no: `answerOfferAction`;
 * `ClaimReplyBox`: `sendClaimMessageAction`), its answer as JSON (nothing back is `{}`); where its
 * `redirect()` goes (signed out) as `{ location }`. They read the session and check the request
 * is the shopper's themselves; the ids are only passed on.
 */
async function requestJson(action: string, form: FormData): Promise<Response> {
  try {
    if (action === 'offer-answer') {
      const r = await answerOfferAction(
        field(form, 'requestId'),
        Number(field(form, 'orderNumber')),
        field(form, 'yes') === 'true',
      )
      return Response.json(r ?? {})
    }
    return Response.json(
      await sendClaimMessageAction({
        claimId: field(form, 'claimId'),
        orderNumber: Number(field(form, 'orderNumber')),
        requestNumber: Number(field(form, 'requestNumber')),
        // Longer than a message may be, so the action's own length check still answers.
        body: longField(form, 'body'),
      }),
    )
  } catch (err) {
    const to = redirectTarget(err)
    if (!to) throw err
    return Response.json({ location: to })
  }
}

/** The longest value read from a field; the checks refuse anything near it anyway. */
const MAX_FIELD = 2000

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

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

/** A claim message's text: cut only well past `CLAIM_MESSAGE_MAX`, so the action refuses it. */
const longField = (form: FormData, name: string): string => {
  const v = form.get(name)
  return typeof v === 'string' ? v.slice(0, MAX_FIELD * 2) : ''
}

/**
 * The address form's values, as the React form sends them to `saveAddressAction`. Its inputs are
 * named by their ids (`address-<id or new>-name`...; the state's hidden select `-state`), the
 * default switch `isDefault=true` when on.
 */
function addressInput(form: FormData, id: string): Record<string, unknown> {
  const p = `address-${id || 'new'}`
  return {
    name: field(form, `${p}-name`),
    phone: field(form, `${p}-phone`),
    line1: field(form, `${p}-line1`),
    line2: field(form, `${p}-line2`),
    city: field(form, `${p}-city`),
    stateCode: field(form, `${p}-state`),
    pincode: field(form, `${p}-pincode`),
    isDefault: field(form, 'isDefault') === 'true',
  }
}

/** The plain twin of one account server action, or null when `action` is not one of them. */
export async function accountFormAction(
  req: Request,
  storeId: string,
  action: string,
): Promise<Response | null> {
  if (!ACCOUNT_FORM_ACTIONS.has(action)) return null
  if (!sameOriginForm(req)) return new Response('Forbidden', { status: 403 })
  const rust = await accountActionFromRust(req, `account/${action}`)
  if (rust) {
    if (rust.status < 400) revalidatePath('/account/addresses')
    return rust
  }
  const form = (await req.formData().catch(() => null)) ?? new FormData()
  const id = field(form, 'id')
  if (id && !UUID.test(id)) return new Response('Choose an address', { status: 422 })
  if (!id && action !== 'address-save') return new Response('Choose an address', { status: 422 })
  // As `me()` in the server actions: no session goes to sign in.
  const me = await currentCustomer(storeId)
  if (!me) return go(req, '/account/login', { ok: false })

  if (action === 'address-save') {
    const r = await saveShopperAddress(storeId, me.id, id || null, addressInput(form, id))
    if (!r.ok) {
      return go(req, `/account/addresses?edit=${id || 'new'}`, { ok: false, errors: r.errors })
    }
  } else if (action === 'address-delete') {
    await deleteShopperAddress(storeId, me.id, id)
  } else {
    await defaultShopperAddress(storeId, me.id, id)
  }
  revalidatePath('/account/addresses')
  return go(req, '/account/addresses', { ok: true })
}

/**
 * The script-only twin of one account server action (`ACCOUNT_JSON_ACTIONS`), or null when
 * `action` is not one of them. Same origin, the session's shopper; the server action's answer as
 * JSON (`{ ok: false, location }` without a session, as its `redirect` to sign in).
 */
export async function accountJsonAction(
  req: Request,
  storeId: string,
  action: string,
): Promise<Response | null> {
  if (!ACCOUNT_JSON_ACTIONS.has(action)) return null
  if (!sameOriginForm(req)) return new Response('Forbidden', { status: 403 })
  const form = (await req.formData().catch(() => null)) ?? new FormData()
  // They read the session themselves and keep every check (rate limits, the code, the channels).
  if (PRIVACY_ACTIONS.has(action)) return privacyJson(action, form)
  if (REQUEST_ACTIONS.has(action)) return requestJson(action, form)
  const me = await currentCustomer(storeId)
  if (!me) return Response.json({ ok: false, location: '/account/login' })
  if (action === 'profile-save') {
    // `saveProfileAction`, with the values `ProfileForm` sends (the offers as `true`/`false`).
    const r = await saveShopperProfile(storeId, me.id, {
      name: field(form, 'name'),
      phone: field(form, 'phone'),
      acceptsMarketing: field(form, 'acceptsMarketing') === 'true',
      acceptsWhatsapp: field(form, 'acceptsWhatsapp') === 'true',
      acceptsSms: field(form, 'acceptsSms') === 'true',
    })
    if (r.ok) revalidatePath('/account', 'layout')
    return Response.json(r)
  }
  // `saveBirthdayAction`.
  const r = await saveShopperBirthday(storeId, me.id, field(form, 'birthday'))
  if (r.ok) revalidatePath('/account/points')
  return Response.json(r)
}
