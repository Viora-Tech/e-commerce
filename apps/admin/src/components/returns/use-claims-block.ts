'use client'

import { useState } from 'react'
import { toast } from 'sonner'
import type { ActionItem } from '@/components/layout/action-menu'
import { claimGuardContent } from '@/data/claim-guard'
import { useCopy } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'

/** Who blocked the customer and when; null when they can make claims. */
export type ClaimsBlock = { at: Date | string; by: string | null } | null

/**
 * "Block from claims" (red, asks first) or "Allow claims again" for one customer, as menu items:
 * only the one that applies is shown. The caller draws the confirm popup from `confirm`.
 */
export function useClaimsBlock(
  customerId: string | null | undefined,
  block: ClaimsBlock,
  onChanged: () => void,
) {
  const { block: copy } = useCopy(claimGuardContent)
  const [asking, setAsking] = useState(false)
  const [busy, setBusy] = useState(false)

  const run = async (blocked: boolean) => {
    if (!customerId) return
    setBusy(true)
    try {
      await api.aftercare.blockClaims({ customerId, blocked })
      toast.success(blocked ? copy.doneBlocked : copy.doneUnblocked)
      setAsking(false)
      onChanged()
    } catch (err) {
      toast.error(errorText(err, copy.failed))
    } finally {
      setBusy(false)
    }
  }

  const items: ActionItem[] = [
    {
      label: copy.block,
      destructive: true,
      hidden: !customerId || block !== null,
      onSelect: () => setAsking(true),
    },
    {
      label: copy.unblock,
      hidden: !customerId || block === null,
      disabled: busy,
      onSelect: () => void run(false),
    },
  ]

  return {
    items,
    busy,
    /** A switch's change: blocking asks first, allowing again runs at once. */
    change: (blocked: boolean) => (blocked ? setAsking(true) : void run(false)),
    confirm: {
      open: asking,
      onOpenChange: setAsking,
      busy,
      title: copy.confirmTitle,
      body: copy.confirmBody,
      confirmLabel: copy.confirm,
      tone: 'destructive' as const,
      onConfirm: () => run(true),
    },
  }
}
