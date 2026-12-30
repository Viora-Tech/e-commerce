/** SOURCE OF TRUTH: signed program terms — WHAT: the copy an applicant signs (the terms text as shown, their typed name and drawn signature, when, and from where), its hash, and what the admin shows of it / WHY: the store keeps proof of what each affiliate agreed to; later edits to the terms never change a signed copy. Same signature rules as company contracts (`ContractSignSchema`). */
import { createHash } from 'node:crypto'
import {
  type ContractSignInput,
  ContractSignSchema,
  type Signature,
  SignatureSchema,
} from '@commerce/core/contracts'
import { z } from 'zod'
import { AffiliateError } from './store-settings'

/** The SHA-256 of the terms text a page showed; signing must send it back. */
export const termsSha256 = (text: string): string =>
  createHash('sha256').update(text, 'utf8').digest('hex')

/**
 * Kept in `affiliate.signed_terms`. `ip` and `device` are dropped when the customer is erased;
 * the text, name and signature stay as the store's proof (as signed contracts do).
 */
export const SignedTermsSchema = z.object({
  v: z.literal(1),
  /** The terms exactly as shown when they signed. */
  text: z.string(),
  sha256: z.string(),
  name: z.string(),
  signature: SignatureSchema,
  /** ISO time they signed. */
  at: z.string(),
  ip: z.string().nullish(),
  device: z.string().nullish(),
})
export type SignedTerms = z.infer<typeof SignedTermsSchema>

/** What the applicant sends with the form: name, drawn signature, the tick, the copy shown. */
export type TermsSignInput = ContractSignInput

/**
 * The signed copy of `terms`, checked the way a contract signature is: a full name, a real
 * drawing, the tick, and the hash of the copy the page showed. Terms edited while the page was
 * open are refused, so nobody signs text they did not see.
 */
export function signTerms(
  terms: string,
  input: TermsSignInput,
  from: { ip: string | null; userAgent: string | null },
  now = new Date(),
): SignedTerms {
  const parsed = ContractSignSchema.safeParse(input)
  if (!parsed.success) {
    throw new AffiliateError(
      'TERMS_NOT_SIGNED',
      parsed.error.issues[0]?.message ?? 'Sign the program terms',
    )
  }
  const sha256 = termsSha256(terms)
  if (parsed.data.shown !== sha256) {
    throw new AffiliateError(
      'TERMS_CHANGED',
      'The program terms changed since you opened this page. Reload it and read them again',
    )
  }
  return {
    v: 1,
    text: terms,
    sha256,
    name: parsed.data.name,
    signature: parsed.data.signature,
    at: now.toISOString(),
    ip: from.ip?.slice(0, 64) ?? null,
    device: from.userAgent?.slice(0, 400) ?? null,
  }
}

/** What the admin shows: never the internet address or device. Null when none was signed. */
export type SignedTermsView = { name: string; at: string; signature: Signature; text: string }

export function signedTermsView(raw: unknown): SignedTermsView | null {
  if (raw == null) return null
  const r = SignedTermsSchema.safeParse(raw)
  if (!r.success) return null
  return { name: r.data.name, at: r.data.at, signature: r.data.signature, text: r.data.text }
}
