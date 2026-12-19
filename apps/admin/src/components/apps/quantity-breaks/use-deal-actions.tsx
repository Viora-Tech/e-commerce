'use client'

import { type ReactNode, useState } from 'react'
import { toast } from 'sonner'
import ConfirmDialog from '@/components/layout/confirm-dialog'
import { quantityBreaksContent } from '@/data/quantity-breaks'
import { useCopy } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'

type Deal = { id: string; name: string }
type Done = { copyId?: string; gone?: true }

/**
 * Pause, turn on, duplicate and delete a deal, each with its toast; a refusal (a product already in
 * another live deal) shows the server's words. Delete asks first: render `confirm` with the page.
 */
export function useDealActions(deal: Deal, onDone: (result: Done) => void) {
  // Hooks
  const { actions: copy } = useCopy(quantityBreaksContent)
  const [asking, setAsking] = useState(false)
  const [busy, setBusy] = useState(false)

  // Helpers
  const run = async (work: () => Promise<Done>, done: string) => {
    setBusy(true)
    try {
      const result = await work()
      toast.success(done)
      onDone(result)
    } catch (err) {
      toast.error(errorText(err, copy.failed))
    } finally {
      setBusy(false)
    }
  }

  // Event handlers
  const handleLive = (live: boolean) =>
    run(
      async () => {
        await api.quantityBreaks.setLive({ id: deal.id, live })
        return {}
      },
      live ? copy.resumed : copy.paused,
    )
  const handleDuplicate = () =>
    run(
      async () => ({ copyId: (await api.quantityBreaks.duplicate({ id: deal.id })).id }),
      copy.duplicated,
    )
  const handleRemove = () =>
    run(async () => {
      await api.quantityBreaks.delete({ id: deal.id })
      return { gone: true }
    }, copy.removed)

  const confirm: ReactNode = (
    <ConfirmDialog
      open={asking}
      onOpenChange={setAsking}
      title={copy.removeTitle(deal.name)}
      body={copy.removeBody}
      confirmLabel={copy.remove}
      cancelLabel={copy.cancel}
      tone="destructive"
      onConfirm={handleRemove}
      stopPropagation
    />
  )
  return { busy, confirm, handleLive, handleDuplicate, askRemove: () => setAsking(true) }
}
