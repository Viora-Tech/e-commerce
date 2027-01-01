'use client'

import { Package } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import { useState } from 'react'
import { toast } from 'sonner'
import ConfirmDialog from '@/components/layout/confirm-dialog'
import { returnDetailContent } from '@/data/returns'
import { useCopy } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'
import type { ReturnDetail } from './return-types'

type RestockButtonProps = { detail: ReturnDetail; onChanged: () => void }

/** True when the item arrived damaged, or the warranty test found a fault or damage. */
function markedDamaged(r: ReturnDetail): boolean {
  return r.condition === 'damaged' || r.testResult === 'fault' || r.testResult === 'not_covered'
}

/**
 * The return's items go back in stock. One click for good or used items; a damaged one asks
 * first, so it is not put up for sale again by mistake. Shows a quiet note once they are back.
 */
export default function RestockButton({ detail: r, onChanged }: RestockButtonProps) {
  // Hooks
  const copy = useCopy(returnDetailContent.restock)
  const returnDetailCopy = useCopy(returnDetailContent)
  const [busy, setBusy] = useState(false)
  const [confirming, setConfirming] = useState(false)

  // Event handlers
  const handleRestock = async () => {
    setBusy(true)
    try {
      const out = await api.returns.restock({ id: r.id })
      toast.success(copy.done(out.moved))
      setConfirming(false)
      onChanged()
    } catch (err) {
      toast.error(errorText(err, returnDetailCopy.failed))
    } finally {
      setBusy(false)
    }
  }
  const handleClick = () => {
    if (markedDamaged(r)) setConfirming(true)
    else void handleRestock()
  }

  // Early returns
  if (r.restockedAt) return <span className="text-caption text-success">{copy.already}</span>

  return (
    <>
      <Button variant="outline" onClick={handleClick} disabled={busy}>
        <Package aria-hidden="true" />
        {copy.button}
      </Button>
      <ConfirmDialog
        tone="default"
        open={confirming}
        title={copy.damagedTitle}
        body={copy.damagedBody}
        confirmLabel={copy.button}
        busy={busy}
        onOpenChange={setConfirming}
        onConfirm={() => void handleRestock()}
      />
    </>
  )
}
