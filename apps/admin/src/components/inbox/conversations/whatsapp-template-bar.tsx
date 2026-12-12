'use client'

import type { InboxTemplate } from '@commerce/core/inbox'
import { Clock } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import { useState } from 'react'
import { toast } from 'sonner'
import { inboxConversationsContent } from '@/data/inbox-conversations'
import { useCopy } from '@/hooks/use-copy'
import { errorText } from '@/lib/api-errors'
import WhatsappTemplateDialog from './whatsapp-template-dialog'

type WhatsappTemplateBarProps = {
  conversationId: string
  onSend: (message: { kind: 'template'; body: string; template: InboxTemplate }) => Promise<void>
}

/**
 * Above the composer on a WhatsApp thread once the 24-hour window has closed: says why free
 * text is off and opens the approved-template picker. A reply from the customer opens the
 * window again, and the bar goes away.
 */
export default function WhatsappTemplateBar({ conversationId, onSend }: WhatsappTemplateBarProps) {
  // Hooks
  const copy = useCopy(inboxConversationsContent)
  const [open, setOpen] = useState(false)

  // Event handlers
  const handleSend = async (m: { body: string; template: InboxTemplate }) => {
    try {
      await onSend({ kind: 'template', ...m })
      toast.success(copy.composer.sent)
      return true
    } catch (err) {
      toast.error(errorText(err, copy.failed))
      return false
    }
  }

  // Render logic
  const t = copy.composer.template

  return (
    <div className="border-t border-hairline px-3 pt-3">
      <div className="flex flex-wrap items-center gap-3 rounded-xl border border-hairline bg-muted/40 px-3 py-2.5">
        <Clock className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        <div className="flex min-w-0 flex-1 flex-col">
          <p className="text-body-strong">{t.closedTitle}</p>
          <p className="text-caption text-muted-foreground">{t.closedBody}</p>
        </div>
        <Button size="sm" onClick={() => setOpen(true)}>
          {t.choose}
        </Button>
      </div>
      {open ? (
        <WhatsappTemplateDialog
          conversationId={conversationId}
          onClose={() => setOpen(false)}
          onSend={handleSend}
        />
      ) : null}
    </div>
  )
}
