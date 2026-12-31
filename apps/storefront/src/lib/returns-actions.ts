'use server'

import 'server-only'

import { returnLabel, type WarrantyProblem } from '@commerce/core'
import { redirect } from 'next/navigation'
import { returnsPageContent } from '@/data/returns-page'
import type { AftercareOwner } from './aftercare-owner'
import {
  type RequestResult,
  sendExchangeRequest,
  sendReturnRequest,
  sendWarrantyClaim,
} from './aftercare-submit'
import { currentCustomer } from './customer-session'
import { requestStoreId } from './request-store'
import type { ReturnsKind } from './returns-choices'
import { returnsCookieOrder } from './returns-session'
import {
  type FindState,
  findReturnsOrder,
  leaveReturnsOrder,
  resendReturnsCode,
  verifyReturnsCode,
} from './returns-steps'

/*
 * The public "Return or claim" page's server actions. Steps 1 and 2 are `returns-steps.ts`,
 * shared with the plain form posts `/theme-actions/returns-*` (`plain-form-actions.ts`); these
 * wrappers turn its reason keys into the page's words and redirects.
 */

const copy = returnsPageContent

export type { FindState }

/** Step 1: the order number and its phone or email. */
export async function findReturnsOrderAction(
  _state: FindState,
  form: FormData,
): Promise<FindState> {
  const found = await findReturnsOrder(form)
  if ('owned' in found) redirect(`/returns?order=${found.owned}`)
  return found
}

/** "Send a new code" on step 2, for the order the first code went to. */
export async function resendReturnsCodeAction(): Promise<{ error: string } | undefined> {
  const refused = await resendReturnsCode()
  if (!refused) return
  if (refused === 'gone' || refused === 'limited') return { error: copy.code.errors[refused] }
  return { error: copy.find.errors[refused] }
}

/** Step 2: the code proves the inbox; the order opens for 30 minutes on this browser. */
export async function verifyReturnsCodeAction(code: string): Promise<{ error: string }> {
  const refused = await verifyReturnsCode(code)
  if (refused) return { error: copy.code.errors[refused] }
  redirect('/returns')
}

/** "Use another order": forget the one this browser opened. */
export async function leaveReturnsOrderAction(): Promise<void> {
  await leaveReturnsOrder()
  redirect('/returns')
}

export type ReturnsRequestInput = {
  orderNumber: number
  kind: ReturnsKind
  lines: { orderLineId: string; quantity: number }[]
  reason: string
  problem: WarrantyProblem | null
  variantId: string | null
  serialNumber: string
  note: string
  photos: string[]
  videoUrl: string | null
}

export type ReturnsSent = { ok: true; label: string; status: string } | { ok: false; error: string }

const sentOf = (r: RequestResult): ReturnsSent =>
  r.ok ? { ok: true, label: returnLabel(r.number), status: r.status } : r

/** Steps 3 to 5: send what the shopper picked, for the order this browser may act on. */
export async function sendReturnsRequestAction(input: ReturnsRequestInput): Promise<ReturnsSent> {
  const storeId = await requestStoreId()
  const me = await currentCustomer(storeId)
  const owner: AftercareOwner = {
    customerId: me?.id ?? null,
    orderId: await returnsCookieOrder('access', storeId),
  }
  if (!owner.customerId && !owner.orderId) return { ok: false, error: copy.errors.gone }
  const [first] = input.lines
  if (input.kind === 'refund') {
    return sentOf(
      await sendReturnRequest(storeId, owner, {
        orderNumber: input.orderNumber,
        lines: input.lines,
        reason: input.reason,
        note: input.note,
        photos: input.photos,
        videoUrl: input.videoUrl,
        preference: 'refund',
        exchange: [],
      }),
    )
  }
  if (!first) return { ok: false, error: copy.errors.generic }
  if (input.kind === 'exchange') {
    return sentOf(
      await sendExchangeRequest(
        storeId,
        owner,
        {
          orderNumber: input.orderNumber,
          orderLineId: first.orderLineId,
          quantity: 1,
          variantId: input.variantId ?? '',
          wantedPickup: 'courier',
          addressId: null,
          note: input.note,
        },
        copy.errors.noCustomer,
      ),
    )
  }
  if (!input.problem) return { ok: false, error: copy.what.errors.problem }
  return sentOf(
    await sendWarrantyClaim(
      storeId,
      owner,
      {
        orderNumber: input.orderNumber,
        orderLineId: first.orderLineId,
        problem: input.problem,
        note: input.note,
        photos: input.photos,
        videoUrl: input.videoUrl,
        serialNumber: input.serialNumber,
        wantedPickup: 'courier',
        addressId: null,
      },
      copy.errors.noCustomer,
    ),
  )
}
