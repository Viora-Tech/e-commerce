'use server'

import 'server-only'

import {
  askContractChange,
  ContractError,
  contractTimeLabel,
  markContractViewed,
  signContract,
} from '@commerce/core'
import type { ContractSignInput, Signature } from '@commerce/core/contracts'
import { logger } from '@commerce/observability/logging'
import { headers } from 'next/headers'
import { clientIp, rateLimited } from './rate-limit'
import { requestStoreId } from './request-store'
import { inStore } from './store-context'

/*
 * What a company does with its private contract link (`/contract/<token>`). The store is the one
 * the hostname resolved to and the token is the only proof of who is there, so each action reads
 * it again. Nothing here places an order, and no log names the token.
 */

type Refusal = { ok: false; reason: 'busy' | 'gone' | 'changed' | 'failed'; message?: string }

const VIEW_RULE = { limit: 60, windowMs: 10 * 60_000 }
const SIGN_RULE = { limit: 20, windowMs: 10 * 60_000 }
const ASK_RULE = { limit: 10, windowMs: 60 * 60_000 }

async function allowed(scope: string, storeId: string, rule: typeof SIGN_RULE) {
  return (await rateLimited(scope, `${storeId}:${clientIp(await headers())}`, rule)).ok
}

function refusal(err: unknown, storeId: string): Refusal {
  if (err instanceof ContractError) {
    if (err.code === 'CONTRACT_LINK_GONE') return { ok: false, reason: 'gone' }
    if (err.code === 'CONTRACT_CHANGED') return { ok: false, reason: 'changed' }
    return { ok: false, reason: 'failed', message: err.message }
  }
  logger.error('contract link action failed', {
    storeId,
    error: err instanceof Error ? err.name : 'unknown',
  })
  return { ok: false, reason: 'failed' }
}

/** Called once the person touches, scrolls or types, so a link preview never counts as a view. */
export async function contractViewedAction(token: string): Promise<void> {
  const storeId = await requestStoreId()
  if (!(await allowed('contract-view:ip', storeId, VIEW_RULE))) return
  await inStore(storeId, (tx) => markContractViewed({ tx, storeId }, String(token))).catch(
    (err: unknown) => void refusal(err, storeId),
  )
}

export async function signContractAction(
  token: string,
  input: ContractSignInput,
): Promise<{ ok: true; signed: { name: string; signature: Signature; at: string } } | Refusal> {
  const storeId = await requestStoreId()
  if (!(await allowed('contract-sign:ip', storeId, SIGN_RULE))) return { ok: false, reason: 'busy' }
  const h = await headers()
  try {
    return await inStore(storeId, async (tx) => {
      const ctx = { tx, storeId }
      // Core checks the name, the strokes, the tick and the copy shown (`ContractSignSchema`).
      const { signed } = await signContract(ctx, String(token), input, {
        ip: clientIp(h),
        userAgent: h.get('user-agent'),
      })
      const at = await contractTimeLabel(ctx, signed.at)
      return { ok: true, signed: { name: signed.name, signature: signed.signature, at } }
    })
  } catch (err) {
    return refusal(err, storeId)
  }
}

export async function askContractChangeAction(
  token: string,
  message: string,
): Promise<{ ok: true } | Refusal> {
  const storeId = await requestStoreId()
  if (!(await allowed('contract-ask:ip', storeId, ASK_RULE))) return { ok: false, reason: 'busy' }
  try {
    await inStore(storeId, (tx) =>
      askContractChange({ tx, storeId }, String(token), String(message ?? '')),
    )
    return { ok: true }
  } catch (err) {
    return refusal(err, storeId)
  }
}
