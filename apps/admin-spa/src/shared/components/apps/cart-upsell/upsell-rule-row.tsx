'use client'

import { MAX_RULE_TARGETS, type SuggestionRule } from '@commerce/core/cart-upsell'
import { Plus, Trash2, X } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@commerce/ui/shadcn/tooltip'
import SelectInput from '@/components/apps/automations/editor/select-input'
import { cartUpsellExtrasContent } from '@/data/cart-upsell-extras'
import { useCopy } from '@/hooks/use-copy'

type UpsellRuleRowProps = {
  rule: SuggestionRule
  index: number
  /** The store's collections as Select options. */
  options: { value: string; label: string }[]
  onChange: (next: SuggestionRule) => void
  onRemove: () => void
}

/**
 * One suggestion rule: "When the cart has a product from [collection], suggest products from
 * [collection], then [collection]" (one to three, in order), with its remove button.
 */
export default function UpsellRuleRow({
  rule,
  index,
  options,
  onChange,
  onRemove,
}: UpsellRuleRowProps) {
  // Hooks
  const { suggestionRules: copy } = useCopy(cartUpsellExtrasContent)

  // Event handlers
  const handleTarget = (at: number, id: string) => {
    // Each collection once per rule, so the order stays clear.
    if (rule.targetCollectionIds.some((t, i) => t === id && i !== at)) return
    onChange({
      ...rule,
      targetCollectionIds: rule.targetCollectionIds.map((t, i) => (i === at ? id : t)),
    })
  }

  const handleRemoveTarget = (at: number) =>
    onChange({
      ...rule,
      targetCollectionIds: rule.targetCollectionIds.filter((_, i) => i !== at),
    })

  const handleAddTarget = () => {
    const unused = options.find((o) => !rule.targetCollectionIds.includes(o.value))
    if (!unused) return
    onChange({ ...rule, targetCollectionIds: [...rule.targetCollectionIds, unused.value] })
  }

  // Render logic
  // A target slot always shows, so a new rule reads as a sentence to complete.
  const targets = rule.targetCollectionIds.length > 0 ? rule.targetCollectionIds : ['']
  return (
    <div className="flex flex-col gap-3 py-3 first:pt-0 last:pb-0">
      <div className="flex items-center gap-2">
        <p className="text-body-strong">{copy.rule(index + 1)}</p>
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                variant="ghost"
                size="icon-sm"
                className="ml-auto"
                aria-label={copy.removeRule}
                onClick={onRemove}
              />
            }
          >
            <Trash2 aria-hidden className="size-4" />
          </TooltipTrigger>
          <TooltipContent side="top">{copy.removeRule}</TooltipContent>
        </Tooltip>
      </div>
      <div className="flex flex-col gap-1.5">
        <p className="text-caption text-muted-foreground">{copy.when}</p>
        <SelectInput
          aria-label={copy.when}
          placeholder={copy.pick}
          value={rule.triggerCollectionId}
          options={options}
          onChange={(id) => onChange({ ...rule, triggerCollectionId: id })}
        />
      </div>
      {targets.map((t, i) => (
        <div key={t || 'new'} className="flex flex-col gap-1.5">
          <p className="text-caption text-muted-foreground">
            {i === 0 ? copy.suggest : copy.thenFrom}
          </p>
          <div className="flex items-center gap-2">
            <SelectInput
              aria-label={i === 0 ? copy.suggest : copy.thenFrom}
              placeholder={copy.pick}
              value={t || null}
              options={options}
              onChange={(id) =>
                rule.targetCollectionIds.length === 0
                  ? onChange({ ...rule, targetCollectionIds: [id] })
                  : handleTarget(i, id)
              }
            />
            {rule.targetCollectionIds.length > 1 ? (
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={copy.removeTarget}
                onClick={() => handleRemoveTarget(i)}
              >
                <X aria-hidden className="size-4" />
              </Button>
            ) : null}
          </div>
        </div>
      ))}
      {rule.targetCollectionIds.length > 0 && rule.targetCollectionIds.length < MAX_RULE_TARGETS ? (
        <Button variant="ghost" size="sm" className="self-start" onClick={handleAddTarget}>
          <Plus aria-hidden className="size-4" />
          {copy.addTarget}
        </Button>
      ) : null}
    </div>
  )
}
