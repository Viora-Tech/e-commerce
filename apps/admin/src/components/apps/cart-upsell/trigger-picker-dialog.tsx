'use client'

import {
  APP_TRIGGER_KINDS,
  type AppDiscountTrigger,
  type AppTriggerKind,
} from '@commerce/core/cart-upsell'
import { Button } from '@commerce/ui/shadcn/button'
import { Dialog, DialogTitle } from '@commerce/ui/shadcn/dialog'
import { Input } from '@commerce/ui/shadcn/input'
import { Label } from '@commerce/ui/shadcn/label'
import { useState } from 'react'
import AppliesToPicker from '@/components/discounts/applies-to-picker'
import DialogContent from '@/components/layout/dialog-content'
import DialogFooter from '@/components/layout/dialog-footer'
import DialogHeader from '@/components/layout/dialog-header'
import { cartUpsellDiscountsContent } from '@/data/cart-upsell-discounts'
import { useCopy } from '@/hooks/use-copy'
import { paiseToRupees, rupeesToPaise } from './editor-state'
import PickList from './pick-list'

type TriggerPickerDialogProps = {
  initial: AppDiscountTrigger | null
  /** The other trigger: a second one of the same family is not offered. */
  others: AppDiscountTrigger[]
  onClose: () => void
  onConfirm: (trigger: AppDiscountTrigger) => void
}

const FAMILY: Record<AppTriggerKind, 'scope' | 'goal'> = {
  products: 'scope',
  collections: 'scope',
  cartTotal: 'goal',
  cartQuantity: 'goal',
}

/** The value typed for a kind, as a trigger; null while it is not valid. */
function toTrigger(kind: AppTriggerKind, ids: string[], text: string): AppDiscountTrigger | null {
  if (kind === 'products' || kind === 'collections') return ids.length ? { kind, ids } : null
  if (kind === 'cartTotal') {
    const paise = rupeesToPaise(text)
    return paise ? { kind, paise } : null
  }
  const n = Number(text)
  return Number.isInteger(n) && n >= 1 ? { kind, quantity: n } : null
}

/**
 * Upcart's "Select a trigger condition": the list (Specific products, Specific collections,
 * Cart total, Cart quantity), then the picked one's small form with Back and Confirm.
 */
export default function TriggerPickerDialog({
  initial,
  others,
  onClose,
  onConfirm,
}: TriggerPickerDialogProps) {
  // Hooks
  const { picker: copy } = useCopy(cartUpsellDiscountsContent)
  const [kind, setKind] = useState<AppTriggerKind | null>(initial?.kind ?? null)
  const [ids, setIds] = useState<string[]>(
    initial && (initial.kind === 'products' || initial.kind === 'collections') ? initial.ids : [],
  )
  const [text, setText] = useState(
    initial?.kind === 'cartTotal'
      ? paiseToRupees(initial.paise)
      : initial?.kind === 'cartQuantity'
        ? String(initial.quantity)
        : '',
  )

  // Event handlers
  const handlePick = (k: AppTriggerKind) => {
    setKind(k)
    setIds([])
    setText('')
  }

  // Render logic
  const taken = new Set(others.map((o) => FAMILY[o.kind]))
  const offered = APP_TRIGGER_KINDS.filter((k) => !taken.has(FAMILY[k]))
  const ready = kind ? toTrigger(kind, ids, text) : null
  return (
    <Dialog open onOpenChange={(o) => (!o ? onClose() : undefined)}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{kind ? copy.triggers[kind].title : copy.triggerTitle}</DialogTitle>
        </DialogHeader>
        {kind === null ? (
          <div className="flex flex-col gap-3">
            <PickList
              items={offered.map((k) => ({ id: k, ...copy.triggers[k] }))}
              onPick={(k) => handlePick(k as AppTriggerKind)}
            />
            <p className="text-caption text-muted-foreground">{copy.notOffered}</p>
          </div>
        ) : kind === 'products' || kind === 'collections' ? (
          <AppliesToPicker kind={kind} ids={ids} onChange={(next) => setIds(next.ids)} />
        ) : (
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="cu-trigger-value">
              {kind === 'cartTotal' ? copy.totalLabel : copy.quantityLabel}
            </Label>
            <Input
              id="cu-trigger-value"
              inputMode={kind === 'cartTotal' ? 'decimal' : 'numeric'}
              value={text}
              onChange={(e) => setText(e.target.value)}
            />
          </div>
        )}
        {kind ? (
          <DialogFooter>
            <Button variant="outline" onClick={() => setKind(null)}>
              {copy.back}
            </Button>
            <Button disabled={!ready} onClick={() => ready && onConfirm(ready)}>
              {copy.confirm}
            </Button>
          </DialogFooter>
        ) : null}
      </DialogContent>
    </Dialog>
  )
}
