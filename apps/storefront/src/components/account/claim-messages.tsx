import { claimThread, markClaimRead, readStoreProfile } from '@commerce/core'
import { formatAccountDateTime } from '@/data/account'
import { claimMessagesContent } from '@/data/claim-messages'
import { ACCOUNT_CARD, ACCOUNT_CARD_TITLE } from '@/lib/account-classes'
import { inStore } from '@/lib/store-context'
import ClaimReplyBox from './claim-reply-box'

type ClaimMessagesProps = {
  storeId: string
  /** The signed-in customer; core refuses a claim that is not on their order. */
  customerId: string
  claimId: string
  orderNumber: number
  requestNumber: number
  timeZone: string
}

const copy = claimMessagesContent

/**
 * A warranty claim's thread on its page in the account: the shop's messages, the customer's own
 * and the claim's status changes, oldest first, then the reply box. Opening it reads the shop's
 * new messages.
 */
export default async function ClaimMessages({
  storeId,
  customerId,
  claimId,
  orderNumber,
  requestNumber,
  timeZone,
}: ClaimMessagesProps) {
  // Helpers
  const viewer = { side: 'customer' as const, customerId }
  const data = await inStore(storeId, async (tx) => {
    const ctx = { storeId, tx }
    const thread = await claimThread(ctx, claimId, viewer)
    if (thread.unread > 0) await markClaimRead(ctx, claimId, viewer)
    return { thread, store: (await readStoreProfile(ctx)).name }
  })

  // Render logic
  const { entries } = data.thread

  return (
    <section className={ACCOUNT_CARD} aria-labelledby="claim-messages">
      <div className="flex flex-col gap-1">
        <h2 id="claim-messages" className={ACCOUNT_CARD_TITLE}>
          {copy.title}
        </h2>
        <p className="text-[0.9375rem] text-ck-muted">{copy.intro}</p>
      </div>
      {entries.length === 0 ? (
        <p className="text-[0.9375rem] text-ck-muted">{copy.empty}</p>
      ) : (
        <ol className="flex flex-col gap-3">
          {entries.map((e) =>
            e.kind === 'status' ? (
              <li
                key={`${e.key}-${e.at.toISOString()}`}
                className="text-center text-[0.8125rem] text-ck-muted"
              >
                {copy.statuses[e.key]} · {formatAccountDateTime(e.at, timeZone)}
              </li>
            ) : (
              <li
                key={e.id}
                className={`flex max-w-[85%] flex-col gap-1 ${e.author === 'customer' ? 'items-end self-end' : 'items-start self-start'}`}
              >
                <p
                  className={`rounded-ck px-3.5 py-2.5 text-[0.9375rem] break-words whitespace-pre-wrap ${e.author === 'customer' ? 'bg-ck-button text-ck-button-ink' : 'border border-ck-line bg-ck-soft text-ck-ink'}`}
                >
                  {e.body}
                </p>
                <p className="text-[0.8125rem] text-ck-muted">
                  {e.author === 'customer' ? copy.you : copy.shop(data.store)} ·{' '}
                  {formatAccountDateTime(e.at, timeZone)}
                  {e.unread ? (
                    <span className="ml-1.5 font-medium text-ck-accent-lift">{copy.newLabel}</span>
                  ) : null}
                </p>
              </li>
            ),
          )}
        </ol>
      )}
      <ClaimReplyBox claimId={claimId} orderNumber={orderNumber} requestNumber={requestNumber} />
    </section>
  )
}
