import { inboxHi } from '@/data/hi/inbox'
import { inboxCopy } from '@/data/inbox'
import { useCopy } from '@/lib/copy'
import type { ConversationRow } from '@/lib/people-types'
import StatusChip from './status-chip'

type ChannelChipProps = { channel: ConversationRow['channel'] }

/** Where a chat came in: green for WhatsApp, blue for the store's own chat (Figma V2). */
export default function ChannelChip({ channel }: ChannelChipProps) {
  // Hooks
  const copy = useCopy(inboxCopy, inboxHi)

  return (
    <StatusChip
      tone={channel === 'whatsapp' ? 'ok' : 'info'}
      label={copy.channel[channel]}
      dot={false}
    />
  )
}
