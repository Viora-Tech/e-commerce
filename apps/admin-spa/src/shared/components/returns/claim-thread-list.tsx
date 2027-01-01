import { Bubble, BubbleContent } from '@commerce/ui/shadcn/bubble'
import { Message, MessageContent, MessageFooter } from '@commerce/ui/shadcn/message'
import RelativeTime from '@/components/layout/relative-time'
import { claimMessagesContent } from '@/data/claim-messages'
import { useCopy } from '@/hooks/use-copy'
import type { api } from '@/lib/api-client'

type Entry = Awaited<ReturnType<typeof api.claimMessages.list>>['entries'][number]

type ClaimThreadListProps = { entries: Entry[] }

const keyOf = (e: Entry): string => (e.kind === 'message' ? e.id : `${e.key}-${String(e.at)}`)

/** A claim's thread, oldest first: the customer on the left, the team on the right, status lines between. */
export default function ClaimThreadList({ entries }: ClaimThreadListProps) {
  // Hooks
  const copy = useCopy(claimMessagesContent)

  // Early returns
  if (entries.length === 0) {
    return <p className="text-body text-muted-foreground">{copy.empty}</p>
  }

  // Render logic
  return (
    <ol className="flex w-full flex-col gap-3">
      {entries.map((e) =>
        e.kind === 'status' ? (
          <li key={keyOf(e)} className="py-1 text-center text-caption text-muted-foreground">
            {copy.statuses[e.key]} · <RelativeTime value={e.at} />
          </li>
        ) : (
          <li key={keyOf(e)}>
            <Message align={e.author === 'customer' ? 'start' : 'end'}>
              <MessageContent>
                <Bubble
                  variant={e.author === 'customer' ? 'muted' : 'default'}
                  align={e.author === 'customer' ? 'start' : 'end'}
                >
                  <BubbleContent className="break-words whitespace-pre-wrap">
                    {e.body}
                  </BubbleContent>
                </Bubble>
              </MessageContent>
              <MessageFooter className="gap-1">
                {e.author === 'customer' ? copy.customer : copy.you} · <RelativeTime value={e.at} />
              </MessageFooter>
            </Message>
          </li>
        ),
      )}
    </ol>
  )
}
