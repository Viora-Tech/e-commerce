'use client'

import { Copy, Pause, Pencil, Play, Trash2 } from '@commerce/ui/icons'
import ActionMenu from '@/components/layout/action-menu'
import { quantityBreaksContent } from '@/data/quantity-breaks'
import { useCopy } from '@/hooks/use-copy'
import { routes } from '@/lib/routes'
import type { LoadedDeal } from './deal-form'
import { useDealActions } from './use-deal-actions'

type DealRowMenuProps = {
  deal: LoadedDeal
  onChanged: () => void
}

/** A deal's menu in the list: only what its state allows (an ended deal is neither paused nor on). */
export default function DealRowMenu({ deal, onChanged }: DealRowMenuProps) {
  // Hooks
  const { actions: copy } = useCopy(quantityBreaksContent)
  const { confirm, handleLive, handleDuplicate, askRemove } = useDealActions(deal, onChanged)

  // Render logic
  const running = deal.state === 'active' || deal.state === 'scheduled'
  const editHref = routes.apps.page('quantity-breaks', 'deals', deal.id)
  return (
    <>
      <ActionMenu
        label={copy.label}
        items={[
          { label: copy.edit, icon: Pencil, href: editHref },
          { label: copy.duplicate, icon: Copy, onSelect: handleDuplicate },
          { label: copy.pause, icon: Pause, onSelect: () => handleLive(false), hidden: !running },
          {
            label: copy.resume,
            icon: Play,
            onSelect: () => handleLive(true),
            hidden: deal.state !== 'paused',
          },
          { label: copy.remove, icon: Trash2, destructive: true, onSelect: askRemove },
        ]}
      />
      {confirm}
    </>
  )
}
