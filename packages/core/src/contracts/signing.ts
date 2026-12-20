/** SOURCE OF TRUTH: company contracts, the company's side — contractForToken, markContractViewed, signContract, askContractChange, contractTimeLabel
 * WHAT:  What a private link opens, and the three things the person holding it can do: be noted as
 *        having opened it, sign it, or ask for a change.
 * WHY:   The link is the only proof of who is there, so a wrong, replaced, cancelled or expired one
 *        all answer the same nothing. Signing locks the row and signs only the copy that was shown:
 *        a double press signs once, and a page left open cannot sign another version.
 *        Signing never places an order.
 */

import { formatInZone } from '@commerce/dates'
import { companyContract, companyContractEvent, store } from '@commerce/db'
import { and, count, eq, gt, gte } from 'drizzle-orm'
import type { StoreContext } from '../context'
import { insertOutboxEvent } from '../outbox/write'
import {
  CONTRACT_CHANGE_MAX,
  type ContractSignInput,
  ContractSignSchema,
  type ContractSnapshot,
  type Signature,
} from './client'
import { ContractError } from './errors'
import { addContractEvent, type ContractRow } from './service'
import { contractsOn } from './settings'
import { contractHash, contractTokenHash } from './snapshot'

/** 32 random bytes as base64url. Anything else is not looked up at all. */
const TOKEN = /^[A-Za-z0-9_-]{43}$/
/** Each time a contract is sent, it takes this many change requests from its link. */
const CHANGES_MAX = 10

async function byToken(
  ctx: StoreContext,
  token: string,
  now: Date,
  lock: boolean,
): Promise<ContractRow | null> {
  if (!TOKEN.test(token) || !(await contractsOn(ctx))) return null
  const query = ctx.tx
    .select()
    .from(companyContract)
    .where(
      and(
        eq(companyContract.tokenHash, contractTokenHash(token)),
        gt(companyContract.tokenExpiresAt, now),
      ),
    )
  const [row] = await (lock ? query.for('update') : query)
  return row && row.status !== 'draft' ? row : null
}

const linkGone = (ctx: StoreContext) =>
  new ContractError('CONTRACT_LINK_GONE', 'This link no longer works', ctx.storeId)

/** "19 Dec 2026, 10:42 am" where the store is: when a contract was signed, on every copy of it. */
export async function contractTimeLabel(ctx: StoreContext, at: Date): Promise<string> {
  const [row] = await ctx.tx
    .select({ timezone: store.timezone })
    .from(store)
    .where(eq(store.id, ctx.storeId))
  return formatInZone(
    at,
    { dateStyle: 'medium', timeStyle: 'short' },
    { timeZone: row?.timezone ?? 'Asia/Kolkata' },
  )
}

type ContractSigned = { name: string; signature: Signature; at: Date }

const signedPart = (row: ContractRow): ContractSigned | null =>
  row.status === 'signed' && row.signedAt
    ? { name: row.signedName ?? '', signature: row.signature as Signature, at: row.signedAt }
    : null

/**
 * The frozen copy behind a private link, or null. Reading it changes nothing: link previews and
 * mail scanners fetch pages, so "viewed" is a separate step the page takes once a person acts.
 */
export async function contractForToken(
  ctx: StoreContext,
  token: string,
  now = new Date(),
): Promise<{
  snapshot: ContractSnapshot
  /** Names the copy shown; signing must send it back. */
  sha256: string
  expiresAt: Date
  signed: ContractSigned | null
  signedFrom: { ip: string | null; device: string | null } | null
} | null> {
  const row = await byToken(ctx, token, now, false)
  if (!row?.snapshot || !row.snapshotSha256 || !row.tokenExpiresAt) return null
  const signed = signedPart(row)
  return {
    snapshot: row.snapshot as ContractSnapshot,
    sha256: row.snapshotSha256,
    expiresAt: row.tokenExpiresAt,
    signed,
    signedFrom: signed ? { ip: row.signedIp, device: row.signedUserAgent } : null,
  }
}

/** Notes the first time a person opened the link. Later calls, and unknown links, do nothing. */
export async function markContractViewed(
  ctx: StoreContext,
  token: string,
  now = new Date(),
): Promise<void> {
  const row = await byToken(ctx, token, now, true)
  if (row?.status !== 'sent') return
  await ctx.tx
    .update(companyContract)
    .set({ status: 'viewed', viewedAt: now, updatedAt: now })
    .where(eq(companyContract.id, row.id))
  await addContractEvent(ctx, row.id, { kind: 'viewed', createdAt: now })
}

/**
 * Signs the copy that was shown. A second press, or a second tab, gets the signature already
 * given back instead of signing again.
 */
export async function signContract(
  ctx: StoreContext,
  token: string,
  input: ContractSignInput,
  from: { ip: string | null; userAgent: string | null },
  now = new Date(),
): Promise<{ signed: ContractSigned; already: boolean }> {
  const data = ContractSignSchema.parse(input)
  const row = await byToken(ctx, token, now, true)
  if (!row) throw linkGone(ctx)
  const before = signedPart(row)
  if (before) return { signed: before, already: true }
  const snapshot = row.snapshot as ContractSnapshot
  if (row.snapshotSha256 !== data.shown || contractHash(snapshot) !== data.shown) {
    throw new ContractError(
      'CONTRACT_CHANGED',
      'This contract changed since you opened it. Reload the page and read it again',
      ctx.storeId,
    )
  }
  await ctx.tx
    .update(companyContract)
    .set({
      status: 'signed',
      signedAt: now,
      viewedAt: row.viewedAt ?? now,
      signedName: data.name,
      signature: data.signature,
      signedIp: from.ip?.slice(0, 64) ?? null,
      signedUserAgent: from.userAgent?.slice(0, 400) ?? null,
      updatedAt: now,
    })
    .where(eq(companyContract.id, row.id))
  await addContractEvent(ctx, row.id, { kind: 'signed', createdAt: now })
  await insertOutboxEvent(ctx.tx, ctx.storeId, 'contract.signed', { contractId: row.id })
  return { signed: { name: data.name, signature: data.signature, at: now }, already: false }
}

/** The company's message about what it wants changed, kept on the contract for the merchant. */
export async function askContractChange(
  ctx: StoreContext,
  token: string,
  message: string,
  now = new Date(),
): Promise<void> {
  const row = await byToken(ctx, token, now, true)
  if (!row) throw linkGone(ctx)
  const invalid = (text: string) => new ContractError('CONTRACT_INVALID', text, ctx.storeId)
  if (row.status === 'signed') throw invalid('This contract is already signed')
  const text = message.trim()
  if (!text) throw invalid('Write what you want changed')
  if (text.length > CONTRACT_CHANGE_MAX) throw invalid('That message is too long')
  const [asked] = await ctx.tx
    .select({ n: count() })
    .from(companyContractEvent)
    .where(
      and(
        eq(companyContractEvent.contractId, row.id),
        eq(companyContractEvent.kind, 'change_asked'),
        gte(companyContractEvent.createdAt, row.sentAt ?? row.createdAt),
      ),
    )
  if ((asked?.n ?? 0) >= CHANGES_MAX) {
    throw invalid('You have already sent several messages. Please wait for an answer')
  }
  await addContractEvent(ctx, row.id, { kind: 'change_asked', message: text, createdAt: now })
  await insertOutboxEvent(ctx.tx, ctx.storeId, 'contract.change_asked', {
    contractId: row.id,
    message: text,
  })
}
