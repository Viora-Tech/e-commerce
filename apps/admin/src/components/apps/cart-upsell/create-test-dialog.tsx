'use client'

import { Label } from '@commerce/ui/shadcn/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@commerce/ui/shadcn/select'
import { Slider } from '@commerce/ui/shadcn/slider'
import { useState } from 'react'
import FormDialog from '@/components/layout/form-dialog'
import { cartUpsellCartsContent } from '@/data/cart-upsell-carts'
import { useCopy } from '@/hooks/use-copy'

type CreateTestDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Draft carts that can be the test cart. */
  drafts: { id: string; name: string }[]
  /** Preselected draft (a row's "Test against the live cart"); empty for a copy of the live cart. */
  initialCartId: string
  busy: boolean
  onStart: (input: { cartId: string | null; percent: number }) => Promise<void>
}

const COPY_OF_LIVE = ''

const first = (v: number | readonly number[]): number => (typeof v === 'number' ? v : (v[0] ?? 50))

/**
 * Upcart's "Create test", from the carts list: pick the cart to test against the live one (a
 * draft, or a copy of the live cart) and the share of visitors who see it, then start.
 */
export default function CreateTestDialog({
  open,
  onOpenChange,
  drafts,
  initialCartId,
  busy,
  onStart,
}: CreateTestDialogProps) {
  // Hooks
  const { testDialog: copy } = useCopy(cartUpsellCartsContent)
  const [cartId, setCartId] = useState(initialCartId)
  const [percent, setPercent] = useState(50)

  // Event handlers
  const handleSubmit = () => onStart({ cartId: cartId || null, percent })

  // Render logic
  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={copy.title}
      description={copy.body}
      submitLabel={copy.start}
      busy={busy}
      onSubmit={handleSubmit}
    >
      <div className="flex flex-col gap-5">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="cu-test-cart">{copy.cart}</Label>
          <Select value={cartId} onValueChange={(v) => v !== null && setCartId(v)}>
            <SelectTrigger id="cu-test-cart">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={COPY_OF_LIVE}>{copy.copyOfLive}</SelectItem>
              {drafts.map((d) => (
                <SelectItem key={d.id} value={d.id}>
                  {d.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="flex flex-col gap-2">
          <div className="flex items-baseline justify-between gap-3">
            <span className="text-body">{copy.traffic}</span>
            <span className="text-body-strong tabular-nums">{percent}%</span>
          </div>
          <Slider
            min={1}
            max={99}
            step={1}
            value={[percent]}
            onValueChange={(v) => setPercent(first(v))}
            aria-label={copy.traffic}
          />
          <p className="text-caption text-muted-foreground">{copy.trafficHelp}</p>
        </div>
      </div>
    </FormDialog>
  )
}
