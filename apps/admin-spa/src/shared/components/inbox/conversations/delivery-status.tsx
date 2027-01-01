'use client'

import { isDeliveryStatus, whatsappSendErrorOf } from '@commerce/core/inbox'
import { Tooltip, TooltipContent, TooltipTrigger } from '@commerce/ui/shadcn/tooltip'
import { inboxConversationsContent } from '@/data/inbox-conversations'
import { useCopy } from '@/hooks/use-copy'

type DeliveryStatusProps = {
  /** `inbox_message.delivery_status`; anything else draws nothing. */
  status: string | null | undefined
  payload: Record<string, unknown> | null
}

/**
 * Where a reply in a WhatsApp thread is: " · Sending", " · Sent", " · Delivered", " · Read",
 * or " · Failed" with WhatsApp's reason on hover and focus. Sits in the message footer.
 */
export default function DeliveryStatus({ status, payload }: DeliveryStatusProps) {
  // Hooks
  const copy = useCopy(inboxConversationsContent)

  // Helpers
  const d = copy.thread.delivery

  // Early returns
  if (!isDeliveryStatus(status)) return null
  if (status !== 'failed') return <span>{` · ${d[status]}`}</span>

  // Render logic
  const reason = whatsappSendErrorOf(payload)?.message || d.unknownReason

  return (
    <>
      {' · '}
      <Tooltip>
        <TooltipTrigger
          render={
            <button
              type="button"
              className="cursor-help text-destructive underline decoration-dotted underline-offset-2"
            />
          }
        >
          {d.failed}
        </TooltipTrigger>
        <TooltipContent side="top" className="max-w-[18rem]">
          {d.failedLabel(reason)}
        </TooltipContent>
      </Tooltip>
    </>
  )
}
