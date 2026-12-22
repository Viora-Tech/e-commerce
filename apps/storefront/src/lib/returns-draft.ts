/**
 * What the shopper has filled in on the "Return or claim" page between picking items and
 * sending, and the one check that decides whether "Continue" may go on. Pure, shared by the
 * page and its tests; the server checks everything again when the request is sent.
 */
import { returnProofGaps } from './return-rules'
import type { ReturnsItem, ReturnsKind } from './returns-choices'

export type ReturnsFile = { url: string; video: boolean }

export type ReturnsDraft = {
  kind: ReturnsKind | null
  /** Return reason code (refund). */
  reason: string
  /** Warranty problem code. */
  problem: string
  /** Wanted variant (exchange). */
  variantId: string
  serial: string
  note: string
  files: ReturnsFile[]
}

export const emptyDraft: ReturnsDraft = {
  kind: null,
  reason: '',
  problem: '',
  variantId: '',
  serial: '',
  note: '',
  files: [],
}

export type DraftProblem =
  | 'kind'
  | 'reason'
  | 'note'
  | 'photo'
  | 'video'
  | 'swap'
  | 'problem'
  | 'serial'

/** Whether the store wants the unboxing video for this draft's reason. */
export const needsVideo = (d: ReturnsDraft, videoReasons: readonly string[]): boolean =>
  d.kind === 'refund' && videoReasons.includes(d.reason)

/** The first thing missing before the review step, or null when the draft can go on. */
export function draftProblem(
  d: ReturnsDraft,
  picked: readonly ReturnsItem[],
  videoReasons: readonly string[],
): DraftProblem | null {
  if (!d.kind) return 'kind'
  if (d.kind === 'refund') {
    if (!d.reason) return 'reason'
    const proof = returnProofGaps({ note: d.note, photos: d.files.filter((f) => !f.video).length })
    if (proof.includes('photos')) return 'photo'
    if (proof.includes('note')) return 'note'
    if (needsVideo(d, videoReasons) && !d.files.some((f) => f.video)) return 'video'
    return null
  }
  if (d.kind === 'exchange') {
    const swaps = picked[0]?.swaps ?? []
    return swaps.some((s) => s.variantId === d.variantId) ? null : 'swap'
  }
  if (!d.problem) return 'problem'
  if (picked[0]?.warranty?.askSerial && !d.serial.trim()) return 'serial'
  return null
}

/** Units of each picked line the request sends back: every returnable one for a refund, else 1. */
export function linesOf(
  kind: ReturnsKind,
  picked: readonly ReturnsItem[],
): { orderLineId: string; quantity: number }[] {
  return picked.map((i) => ({
    orderLineId: i.lineId,
    quantity: kind === 'refund' ? Math.max(1, i.refund) : 1,
  }))
}
