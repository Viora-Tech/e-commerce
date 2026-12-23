import { claimMessagesContent } from '@/data/claim-messages'

type ClaimMessageBubbleProps = {
  /** Customer messages sit on the right in the shop's button colour; the shop's on the left. */
  mine: boolean
  body: string
  /** "You" or the shop's name, read out before the message and shown under it. */
  sender: string
  /** The shop's first letter in the round mark beside its messages. */
  initial: string
  time: string
  at: Date
  unread: boolean
}

const copy = claimMessagesContent

/** One message of a warranty claim's chat: the bubble, then who wrote it and when. */
export default function ClaimMessageBubble({
  mine,
  body,
  sender,
  initial,
  time,
  at,
  unread,
}: ClaimMessageBubbleProps) {
  // Render logic
  const bubble = mine
    ? 'rounded-[1rem] rounded-br-[0.25rem] bg-ck-button text-ck-button-ink'
    : 'rounded-[1rem] rounded-bl-[0.25rem] border border-ck-line bg-ck-soft text-ck-ink'

  return (
    <li className={`flex items-end gap-2 ${mine ? 'justify-end' : 'justify-start'}`}>
      {mine ? null : (
        <span
          aria-hidden="true"
          className="mb-5 flex size-7 shrink-0 items-center justify-center rounded-full bg-ck-button text-[0.75rem] font-bold text-ck-button-ink"
        >
          {initial}
        </span>
      )}
      <div
        className={`flex min-w-0 max-w-[85%] flex-col gap-1 sm:max-w-[26rem] ${mine ? 'items-end' : 'items-start'}`}
      >
        <p
          className={`px-3.5 py-2.5 text-[0.9375rem] font-normal leading-[1.45] wrap-anywhere whitespace-pre-wrap ${bubble}`}
        >
          <span className="sr-only">{copy.wrote(sender)} </span>
          {body}
        </p>
        <p className="text-[0.75rem] text-ck-muted">
          <span aria-hidden="true">{sender} · </span>
          <time dateTime={at.toISOString()}>{time}</time>
          {unread ? (
            <span className="font-semibold text-ck-accent-lift"> · {copy.newLabel}</span>
          ) : null}
        </p>
      </div>
    </li>
  )
}
