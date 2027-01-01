'use client'

import { Pencil } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import { useState } from 'react'
import DataCard from '@/components/layout/data-card'
import { orderNotesCardContent } from '@/data/order-cards'
import { useCopy } from '@/hooks/use-copy'
import OrderNoteDialog from './order-note-dialog'

type OrderNotesCardProps = {
  orderId: string
  /** The order's note (what the customer wrote at checkout, or staff since); null when none. */
  note: string | null
  /** Saved: reload the order (the timeline line comes with it). */
  onChanged: () => void
}

/**
 * The order page's Notes card, at the top of the side column as on Shopify: the order's note on
 * one line (the full text on hover and in the editor), with a pencil to add or change it.
 */
export default function OrderNotesCard({ orderId, note, onChanged }: OrderNotesCardProps) {
  // Hooks
  const copy = useCopy(orderNotesCardContent)
  const [editing, setEditing] = useState(false)

  // Render logic
  const text = note?.trim() ?? ''

  return (
    <DataCard
      title={copy.title}
      action={
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label={copy.edit}
          title={copy.edit}
          onClick={() => setEditing(true)}
        >
          <Pencil />
        </Button>
      }
    >
      {text ? (
        <p className="truncate text-body" title={text}>
          {text}
        </p>
      ) : (
        <p className="text-body text-muted-foreground">{copy.empty}</p>
      )}
      {editing ? (
        <OrderNoteDialog
          orderId={orderId}
          note={text}
          onClose={() => setEditing(false)}
          onSaved={onChanged}
        />
      ) : null}
    </DataCard>
  )
}
