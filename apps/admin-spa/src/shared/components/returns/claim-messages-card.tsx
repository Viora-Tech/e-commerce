'use client'

import { CLAIM_MESSAGE_MAX } from '@commerce/core/claim-messages'
import { Send } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import { Field, FieldDescription, FieldLabel } from '@commerce/ui/shadcn/field'
import { Textarea } from '@commerce/ui/shadcn/textarea'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import DataCard from '@/components/layout/data-card'
import StatusChip from '@/components/layout/status-chip'
import LoadFailed from '@/components/states/load-failed'
import { claimMessagesContent } from '@/data/claim-messages'
import { useCopy } from '@/hooks/use-copy'
import { useLoad } from '@/hooks/use-load'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'
import ClaimThreadList from './claim-thread-list'

type ClaimMessagesCardProps = { claimId: string }

/**
 * Orders → Returns → a warranty claim: the thread with the customer and a reply box. A message
 * emails the customer; their answers show here and as a dot in the Returns list until opened.
 */
export default function ClaimMessagesCard({ claimId }: ClaimMessagesCardProps) {
  // Hooks
  const copy = useCopy(claimMessagesContent)
  const [body, setBody] = useState('')
  const [busy, setBusy] = useState(false)
  const { data, failed, retry, setData } = useLoad(
    () => api.claimMessages.list({ claimId }),
    [claimId],
  )
  // Opening the card reads the customer's replies; the chip stays until the next visit.
  useEffect(() => {
    if ((data?.unread ?? 0) > 0) api.claimMessages.markRead({ claimId }).catch(() => undefined)
  }, [data?.unread, claimId])

  // Event handlers
  const handleSend = async () => {
    const text = body.trim()
    if (!text || busy) return
    setBusy(true)
    try {
      const sent = await api.claimMessages.send({ claimId, body: text })
      setData((d) =>
        d
          ? {
              ...d,
              entries: [...d.entries, { kind: 'message', ...sent, unread: false }],
            }
          : d,
      )
      setBody('')
      toast.success(copy.sent)
    } catch (err) {
      toast.error(errorText(err, copy.failed))
    } finally {
      setBusy(false)
    }
  }

  // Render logic
  const left = CLAIM_MESSAGE_MAX - body.length
  const unread = data?.unread ?? 0

  return (
    <DataCard
      title={
        <>
          {copy.title}
          {unread > 0 ? <StatusChip tone="attention">{copy.unread(unread)}</StatusChip> : null}
        </>
      }
      subtitle={copy.intro}
      bodyClassName="flex flex-col gap-4"
    >
      {failed ? (
        <LoadFailed failed={failed} onRetry={retry} size="inline" />
      ) : data ? (
        <ClaimThreadList entries={data.entries} />
      ) : null}
      <Field>
        <FieldLabel htmlFor="claim-message">{copy.label}</FieldLabel>
        <Textarea
          id="claim-message"
          rows={3}
          maxLength={CLAIM_MESSAGE_MAX}
          value={body}
          placeholder={copy.placeholder}
          onChange={(e) => setBody(e.target.value)}
        />
        <FieldDescription aria-live="polite">{copy.left(left)}</FieldDescription>
      </Field>
      <div className="flex justify-end">
        <Button onClick={handleSend} disabled={busy || !body.trim()} aria-busy={busy || undefined}>
          <Send aria-hidden="true" />
          {busy ? copy.sending : copy.send}
        </Button>
      </div>
    </DataCard>
  )
}
