import { claimThread, markClaimRead, readStoreProfile } from '@commerce/core'
import CheckoutIcon from '@/components/checkout/checkout-icon'
import { claimMessagesContent } from '@/data/claim-messages'
import { ACCOUNT_CARD, ACCOUNT_CARD_TITLE } from '@/lib/account-classes'
import { groupByDay, timeOfDay } from '@/lib/claim-thread-days'
import { inStore } from '@/lib/store-context'
import ClaimDaySeparator from './claim-day-separator'
import ClaimMessageBubble from './claim-message-bubble'
import ClaimReplyBox from './claim-reply-box'
import ClaimStatusLine from './claim-status-line'
import ClaimThreadScroll from './claim-thread-scroll'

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
 * A warranty claim's thread on its page in the account, as a chat: the customer's messages on the
 * right, the shop's on the left, status changes centred between them, a separator per day, oldest
 * first, then the reply box. Opening it reads the shop's new messages.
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
  const shop = copy.shop(data.store)
  const initial = (shop.trim()[0] ?? '?').toUpperCase()
  const days = groupByDay(entries, timeZone, new Date(), copy)

  return (
    <section className={ACCOUNT_CARD} aria-labelledby="claim-messages">
      <div className="flex flex-col gap-1">
        <h2 id="claim-messages" className={ACCOUNT_CARD_TITLE}>
          {copy.title}
        </h2>
        <p className="text-[0.9375rem] text-ck-muted">{copy.intro}</p>
      </div>
      <div aria-hidden="true" className="h-px bg-ck-line" />
      {entries.length === 0 ? (
        <div className="flex flex-col items-center gap-2 py-6 text-center">
          <span className="flex size-10 items-center justify-center rounded-full bg-ck-soft text-ck-muted">
            <CheckoutIcon name="chat" className="size-5" />
          </span>
          <p className="text-[0.9375rem] text-ck-muted">{copy.empty}</p>
        </div>
      ) : (
        <ClaimThreadScroll count={entries.length} label={copy.threadLabel}>
          <ol className="flex flex-col gap-3.5">
            {days.map((day) => [
              <ClaimDaySeparator key={day.key} label={day.label} />,
              ...day.entries.map((e) =>
                e.kind === 'status' ? (
                  <ClaimStatusLine
                    key={`${e.key}-${e.at.toISOString()}`}
                    label={copy.statuses[e.key]}
                    time={timeOfDay(e.at, timeZone)}
                    at={e.at}
                  />
                ) : (
                  <ClaimMessageBubble
                    key={e.id}
                    mine={e.author === 'customer'}
                    body={e.body}
                    sender={e.author === 'customer' ? copy.you : shop}
                    initial={initial}
                    time={timeOfDay(e.at, timeZone)}
                    at={e.at}
                    unread={e.unread}
                  />
                ),
              ),
            ])}
          </ol>
        </ClaimThreadScroll>
      )}
      <div aria-hidden="true" className="h-px bg-ck-line" />
      <ClaimReplyBox claimId={claimId} orderNumber={orderNumber} requestNumber={requestNumber} />
    </section>
  )
}
