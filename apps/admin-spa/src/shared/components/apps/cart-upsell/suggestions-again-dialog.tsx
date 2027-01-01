'use client'

import { Label } from '@commerce/ui/shadcn/label'
import { RadioGroup, RadioGroupItem } from '@commerce/ui/shadcn/radio-group'
import { useId, useState } from 'react'
import ConfirmDialog from '@/components/layout/confirm-dialog'
import { cartUpsellSuggestionsContent } from '@/data/cart-upsell-suggestions'
import { useCopy, useFormat } from '@/hooks/use-copy'
import type { SuggestionsEstimate } from './suggestions-types'

type SuggestionsAgainDialogProps = {
  estimate: SuggestionsEstimate
  onClose: () => void
  onConfirm: (includeApproved: boolean) => void
}

type Choice = 'rest' | 'everything'

/**
 * Before picking again: what happens to the products the merchant approved or changed. They are
 * left alone unless the merchant asks for new picks for them too.
 */
export default function SuggestionsAgainDialog({
  estimate,
  onClose,
  onConfirm,
}: SuggestionsAgainDialogProps) {
  // Hooks
  const { againDialog: copy, pick } = useCopy(cartUpsellSuggestionsContent)
  const f = useFormat()
  const id = useId()
  const [choice, setChoice] = useState<Choice>(() =>
    estimate.all.products === 0 ? 'everything' : 'rest',
  )

  // Render logic
  const { all, allAgain, kept, creditsLeft } = estimate
  const cost = choice === 'rest' ? all : allAgain
  const options: { value: Choice; label: string; hint: string; disabled: boolean }[] = [
    {
      value: 'rest',
      label: copy.rest,
      hint:
        all.products === 0
          ? copy.nothing
          : copy.restHint(f.number(all.products), f.number(all.credits)),
      disabled: all.products === 0,
    },
    {
      value: 'everything',
      label: copy.everything,
      hint: copy.everythingHint(f.number(allAgain.products), f.number(allAgain.credits)),
      disabled: false,
    },
  ]
  return (
    <ConfirmDialog
      open
      tone="default"
      title={copy.title}
      body={copy.body(kept)}
      confirmLabel={copy.confirm}
      confirmDisabled={!cost.fits}
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
      onConfirm={() => onConfirm(choice === 'everything')}
    >
      <RadioGroup
        value={choice}
        onValueChange={(v) => setChoice(v === 'everything' ? 'everything' : 'rest')}
        className="gap-4"
      >
        {options.map((o) => (
          <div key={o.value} className="flex items-start gap-3">
            <RadioGroupItem
              value={o.value}
              id={`${id}-${o.value}`}
              disabled={o.disabled}
              className="mt-0.5"
            />
            <div className="flex min-w-0 flex-col gap-0.5">
              <Label htmlFor={`${id}-${o.value}`}>{o.label}</Label>
              <p className="text-caption text-muted-foreground">{o.hint}</p>
            </div>
          </div>
        ))}
      </RadioGroup>
      {cost.fits ? null : (
        <p role="status" className="text-body text-foreground">
          {pick.tooFew(f.number(cost.credits), f.number(creditsLeft ?? 0))}
        </p>
      )}
    </ConfirmDialog>
  )
}
