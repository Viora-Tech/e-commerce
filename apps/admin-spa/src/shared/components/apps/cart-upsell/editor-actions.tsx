'use client'

import type { CartDrawerConfig } from '@commerce/core/cart-upsell'
import { Button } from '@commerce/ui/shadcn/button'
import { useState } from 'react'
import { toast } from 'sonner'
import StatusChip from '@/components/layout/status-chip'
import { cartUpsellContent } from '@/data/cart-upsell'
import { useCopy } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'

type EditorActionsProps = {
  config: CartDrawerConfig
  dirty: boolean
  live: boolean
  version?: 'a' | 'b' | undefined
  /** A cart from the carts list; Publish on a draft cart makes it the live cart. */
  cartId?: string | null | undefined
  /** That cart's role: 'a' (main), 'b' (test) or null (a draft). */
  role?: 'a' | 'b' | null | undefined
  onSaved: (config: CartDrawerConfig, published: boolean) => void
}

/**
 * The editor's status and buttons: Save draft keeps the work (shoppers see nothing), Publish
 * saves, then writes the reward discounts and puts the drawer live.
 */
export default function EditorActions({
  config,
  dirty,
  live,
  version = 'a',
  cartId = null,
  role = 'a',
  onSaved,
}: EditorActionsProps) {
  // Hooks
  const copy = useCopy(cartUpsellContent)
  const [busy, setBusy] = useState<'save' | 'publish' | null>(null)

  // Helpers
  const target = () => (cartId ? { cartId, version } : { version })

  // Event handlers
  const handleSave = async () => {
    setBusy('save')
    try {
      onSaved(await api.cartUpsell.saveDraft({ config, ...target() }), false)
      toast.success(copy.editor.saved)
    } catch (err) {
      toast.error(errorText(err, copy.editor.saveFailed))
    } finally {
      setBusy(null)
    }
  }

  const handlePublish = async () => {
    setBusy('publish')
    try {
      const saved = await api.cartUpsell.saveDraft({ config, ...target() })
      if (cartId && role !== 'b') {
        await api.cartUpsell.activateCart({ id: cartId })
        onSaved(saved, true)
      } else {
        onSaved(await api.cartUpsell.publish({ version }), true)
      }
      toast.success(copy.editor.published)
    } catch (err) {
      toast.error(errorText(err, copy.editor.publishFailed))
    } finally {
      setBusy(null)
    }
  }

  // Render logic
  const status = live ? (dirty ? 'changes' : 'live') : 'draft'
  return (
    <div className="flex items-center gap-2">
      <StatusChip
        tone={status === 'live' ? 'success' : status === 'changes' ? 'attention' : 'neutral'}
      >
        {copy.home.status[status]}
      </StatusChip>
      <Button variant="outline" disabled={!dirty || busy !== null} onClick={handleSave}>
        {copy.editor.save}
      </Button>
      <Button disabled={busy !== null} onClick={handlePublish}>
        {copy.editor.publish}
      </Button>
    </div>
  )
}
