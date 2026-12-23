import type { ClaimStatusKey } from '@commerce/core/claim-messages'

/** The Messages section on a warranty claim's page in the account. Plain words on purpose. */
export const claimMessagesContent = {
  title: 'Messages',
  intro: 'Ask us anything about this claim, or answer our questions here.',
  emailNote: "We'll email you when we reply.",
  empty: 'No messages yet. Write to us here.',
  threadLabel: 'Messages on this claim',
  today: 'Today',
  yesterday: 'Yesterday',
  /** Read out before each message for screen readers: "You wrote" / "Waimers wrote". */
  wrote: (who: string) => `${who} wrote:`,
  shop: (store: string) => store || 'The shop',
  you: 'You',
  newLabel: 'New',
  label: 'Your message',
  placeholder: 'Write your message',
  left: (n: number) => `${n} characters left`,
  send: 'Send message',
  enterHint: 'Enter sends, Shift and Enter starts a new line.',
  sending: 'Sending...',
  sent: 'Message sent.',
  emptyBody: 'Write a message first.',
  failed: 'Your message was not sent. Please try again.',
  rateLimited: 'Too many messages. Please wait a few minutes and try again.',
  statuses: {
    approved: 'Claim approved',
    refused: 'Claim not accepted',
    received: 'We received your item',
    repaired: 'Your item was repaired',
    replaced: 'Your replacement is on its way',
    refunded: 'Money sent back',
    sent_back: 'Your item was sent back to you',
    settled: 'Claim settled',
    cancelled: 'Claim cancelled',
  } satisfies Record<ClaimStatusKey, string>,
}
