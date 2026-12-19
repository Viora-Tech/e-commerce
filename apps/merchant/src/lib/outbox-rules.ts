/**
 * A reply on its way out. `sending`: the server has not answered yet. `refused`: the server said
 * no, so it was not sent. `unsure`: no answer came back, so it may have been sent; the same
 * `clientId` goes out again, and the server keeps one message per `clientId`, so the customer
 * never gets it twice.
 */
export type Outgoing = {
  clientId: string
  conversationId: string
  body: string
  state: 'sending' | 'refused' | 'unsure'
  /** The server's words for a refusal. */
  reason: string | null
}

type Draft = Pick<Outgoing, 'clientId' | 'conversationId' | 'body'>

export function queued(list: Outgoing[], draft: Draft): Outgoing[] {
  return [...list, { ...draft, state: 'sending', reason: null }]
}

/** Whether a Try again may go out: only a reply that is not on its way already. */
export function canRetry(list: Outgoing[], clientId: string): boolean {
  return list.some((o) => o.clientId === clientId && o.state !== 'sending')
}

export function marked(
  list: Outgoing[],
  clientId: string,
  state: Outgoing['state'],
  reason: string | null = null,
): Outgoing[] {
  return list.map((o) => (o.clientId === clientId ? { ...o, state, reason } : o))
}

export function without(list: Outgoing[], clientId: string): Outgoing[] {
  return list.filter((o) => o.clientId !== clientId)
}

/** Replies of this chat the thread does not show yet (a poll may bring one before its answer). */
export function waiting(
  list: Outgoing[],
  conversationId: string,
  messages: { clientId: string | null }[],
): Outgoing[] {
  const arrived = new Set(messages.map((m) => m.clientId))
  return list.filter((o) => o.conversationId === conversationId && !arrived.has(o.clientId))
}
