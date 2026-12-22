/** SOURCE OF TRUTH: warranty claim thread rules — WHAT: the message length, how many customer messages may wait unanswered, and the status lines a claim's step times give / WHY: pure, so the admin and the shop can import the limits without the database */
import { z } from 'zod'

/** The longest message either side may write. */
export const CLAIM_MESSAGE_MAX = 2000

/** Customer messages in a row with no answer from the shop; more waits for the shop. */
export const CLAIM_UNANSWERED_MAX = 5

export const ClaimMessageBodySchema = z.string().trim().min(1).max(CLAIM_MESSAGE_MAX)

export type ClaimSide = 'shop' | 'customer'

/** Who reads or writes: the team, or the signed-in customer whose order it is. */
export type ClaimViewer = { side: 'shop' } | { side: 'customer'; customerId: string }

/** A status change shown as a small line in the thread. */
export type ClaimStatusKey =
  | 'approved'
  | 'refused'
  | 'received'
  | 'repaired'
  | 'replaced'
  | 'refunded'
  | 'sent_back'
  | 'settled'
  | 'cancelled'

export type ClaimThreadEntry =
  | { kind: 'message'; id: string; author: ClaimSide; body: string; at: Date; unread: boolean }
  | { kind: 'status'; key: ClaimStatusKey; at: Date }

type ClaimTimes = {
  status: string
  resolution: string | null
  approvedAt: Date | null
  rejectedAt: Date | null
  receivedAt: Date | null
  resolvedAt: Date | null
  sentBackAt: Date | null
}

const SETTLED: Record<string, ClaimStatusKey> = {
  repair: 'repaired',
  exchange: 'replaced',
  reship: 'replaced',
  refund: 'refunded',
  store_credit: 'refunded',
  send_back: 'settled',
  none: 'settled',
}

/** The claim's status changes so far, oldest first, from the times it already keeps. */
export function claimStatusLines(r: ClaimTimes): { key: ClaimStatusKey; at: Date }[] {
  const lines: { key: ClaimStatusKey; at: Date | null }[] = [
    { key: 'approved', at: r.approvedAt },
    { key: 'refused', at: r.status === 'rejected' ? r.rejectedAt : null },
    { key: 'received', at: r.receivedAt },
    { key: 'sent_back', at: r.sentBackAt },
    {
      key: r.status === 'cancelled' ? 'cancelled' : (SETTLED[r.resolution ?? 'none'] ?? 'settled'),
      at: r.status === 'resolved' || r.status === 'cancelled' ? r.resolvedAt : null,
    },
  ]
  return lines
    .filter((l): l is { key: ClaimStatusKey; at: Date } => l.at !== null)
    .sort((a, b) => a.at.getTime() - b.at.getTime())
}
