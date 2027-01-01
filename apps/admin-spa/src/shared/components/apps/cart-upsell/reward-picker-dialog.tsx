'use client'

import type { AppDiscountReward } from '@commerce/core/cart-upsell'
import { Button } from '@commerce/ui/shadcn/button'
import { Dialog, DialogTitle } from '@commerce/ui/shadcn/dialog'
import { Input } from '@commerce/ui/shadcn/input'
import { Label } from '@commerce/ui/shadcn/label'
import { ToggleGroup, ToggleGroupItem } from '@commerce/ui/shadcn/toggle-group'
import { useState } from 'react'
import AppliesToPicker from '@/components/discounts/applies-to-picker'
import DialogContent from '@/components/layout/dialog-content'
import DialogFooter from '@/components/layout/dialog-footer'
import DialogHeader from '@/components/layout/dialog-header'
import { cartUpsellDiscountsContent } from '@/data/cart-upsell-discounts'
import { useCopy } from '@/hooks/use-copy'
import { paiseToRupees, rupeesToPaise } from './editor-state'
import PickList from './pick-list'

type RewardPickerDialogProps = {
  initial: AppDiscountReward | null
  onClose: () => void
  onConfirm: (reward: AppDiscountReward) => void
}

type Choice = 'gift' | 'cart' | 'freeShipping'

const CHOICES: Choice[] = ['gift', 'cart', 'freeShipping']

const choiceOf = (r: AppDiscountReward | null): Choice | null =>
  !r ? null : r.kind === 'percent' || r.kind === 'fixed' ? 'cart' : r.kind

/** What was set, as a reward; null while it is not valid. */
function toReward(
  choice: Choice,
  method: 'percent' | 'fixed',
  text: string,
  giftIds: string[],
): AppDiscountReward | null {
  if (choice === 'freeShipping') return { kind: 'freeShipping' }
  if (choice === 'gift') return giftIds[0] ? { kind: 'gift', productId: giftIds[0] } : null
  const n = Number(text)
  if (method === 'percent') {
    return Number.isFinite(n) && n > 0 && n <= 100
      ? { kind: 'percent', value: Math.round(n * 100) }
      : null
  }
  const paise = rupeesToPaise(text)
  return paise ? { kind: 'fixed', paise } : null
}

/**
 * Upcart's reward picker: Free gift, Cart discount (Percentage or Fixed amount, then the value)
 * or Free shipping, with Back and Confirm.
 */
export default function RewardPickerDialog({
  initial,
  onClose,
  onConfirm,
}: RewardPickerDialogProps) {
  // Hooks
  const { picker: copy } = useCopy(cartUpsellDiscountsContent)
  const [choice, setChoice] = useState<Choice | null>(choiceOf(initial))
  const [method, setMethod] = useState<'percent' | 'fixed'>(
    initial?.kind === 'fixed' ? 'fixed' : 'percent',
  )
  const [text, setText] = useState(
    initial?.kind === 'percent'
      ? String(initial.value / 100)
      : initial?.kind === 'fixed'
        ? paiseToRupees(initial.paise)
        : '',
  )
  const [giftIds, setGiftIds] = useState<string[]>(
    initial?.kind === 'gift' ? [initial.productId] : [],
  )

  // Event handlers
  const handleMethod = (v: string[]) => {
    const next = v[0]
    if (next === 'percent' || next === 'fixed') {
      setMethod(next)
      setText('')
    }
  }

  const handlePick = (id: string) => {
    const c = id as Choice
    if (c === 'freeShipping') return onConfirm({ kind: 'freeShipping' })
    setChoice(c)
  }

  // Render logic
  const ready = choice ? toReward(choice, method, text, giftIds) : null
  return (
    <Dialog open onOpenChange={(o) => (!o ? onClose() : undefined)}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{choice ? copy.rewards[choice].title : copy.rewardTitle}</DialogTitle>
        </DialogHeader>
        {choice === null || choice === 'freeShipping' ? (
          <PickList
            items={CHOICES.map((c) => ({ id: c, ...copy.rewards[c] }))}
            onPick={handlePick}
          />
        ) : choice === 'gift' ? (
          <div className="flex flex-col gap-1.5">
            <Label>{copy.giftLabel}</Label>
            <AppliesToPicker
              kind="products"
              ids={giftIds}
              onChange={(next) => setGiftIds(next.ids.slice(-1))}
            />
          </div>
        ) : (
          <div className="flex flex-col gap-4">
            <ToggleGroup variant="segmented" value={[method]} onValueChange={handleMethod}>
              <ToggleGroupItem value="percent" className="px-3">
                {copy.percent}
              </ToggleGroupItem>
              <ToggleGroupItem value="fixed" className="px-3">
                {copy.fixed}
              </ToggleGroupItem>
            </ToggleGroup>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="cu-reward-value">
                {method === 'percent' ? copy.percentLabel : copy.fixedLabel}
              </Label>
              <Input
                id="cu-reward-value"
                inputMode="decimal"
                value={text}
                onChange={(e) => setText(e.target.value)}
              />
            </div>
          </div>
        )}
        {choice && choice !== 'freeShipping' ? (
          <DialogFooter>
            <Button variant="outline" onClick={() => setChoice(null)}>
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
