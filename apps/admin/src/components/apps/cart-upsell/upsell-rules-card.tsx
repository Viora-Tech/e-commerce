'use client'

import {
  MAX_SUGGESTION_RULES,
  newTierId,
  type SuggestionRule,
  starterRules,
} from '@commerce/core/cart-upsell'
import { Plus } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import { useState } from 'react'
import { cartUpsellExtrasContent } from '@/data/cart-upsell-extras'
import { useCopy } from '@/hooks/use-copy'
import { useLoad } from '@/hooks/use-load'
import { api } from '@/lib/api-client'
import UpsellRuleRow from './upsell-rule-row'

type UpsellRulesCardProps = {
  rules: SuggestionRule[]
  onChange: (rules: SuggestionRule[]) => void
}

/**
 * Suggestion rules for automatic upsells: "when the cart has a product from this collection,
 * suggest products from these". Empty: what happens without rules, Add rule and a one-click
 * starter set matched to the store's collection titles.
 */
export default function UpsellRulesCard({ rules, onChange }: UpsellRulesCardProps) {
  // Hooks
  const { suggestionRules: copy } = useCopy(cartUpsellExtrasContent)
  const collections = useLoad(() => api.collections.list())
  const [noStarter, setNoStarter] = useState(false)

  // Event handlers
  const handleRules = (next: SuggestionRule[]) => onChange(next.slice(0, MAX_SUGGESTION_RULES))

  const handleAdd = () =>
    handleRules([...rules, { id: newTierId(), triggerCollectionId: null, targetCollectionIds: [] }])

  const handleStarter = () => {
    const starter = starterRules(collections.data ?? [])
    setNoStarter(starter.length === 0)
    if (starter.length > 0) handleRules(starter)
  }

  // Render logic
  const options = (collections.data ?? []).map((c) => ({ value: c.id, label: c.title }))
  return (
    <div className="flex flex-col gap-3 rounded-lg border border-line bg-card p-3">
      <div className="flex flex-col gap-1">
        <p className="text-body-strong">{copy.title}</p>
        <p className="text-caption text-muted-foreground">{copy.intro}</p>
      </div>
      {collections.failed ? (
        <p className="text-caption text-destructive">{copy.loadFailed}</p>
      ) : null}
      {rules.length === 0 ? (
        <div className="flex flex-col gap-3 rounded-md border border-line border-dashed p-3">
          <div className="flex flex-col gap-1">
            <p className="text-body-strong">{copy.emptyTitle}</p>
            <p className="text-caption text-muted-foreground">{copy.emptyBody}</p>
          </div>
          <p className="text-caption text-muted-foreground">{copy.starterHelp}</p>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" disabled={!collections.data} onClick={handleStarter}>
              {copy.starter}
            </Button>
            <Button size="sm" variant="outline" onClick={handleAdd}>
              <Plus aria-hidden className="size-4" />
              {copy.add}
            </Button>
          </div>
          {noStarter ? (
            <p className="text-caption text-muted-foreground">{copy.starterNone}</p>
          ) : null}
        </div>
      ) : (
        <div className="flex flex-col divide-y divide-line">
          {rules.map((r, i) => (
            <UpsellRuleRow
              key={r.id}
              rule={r}
              index={i}
              options={options}
              onChange={(next) => handleRules(rules.map((x) => (x.id === r.id ? next : x)))}
              onRemove={() => handleRules(rules.filter((x) => x.id !== r.id))}
            />
          ))}
        </div>
      )}
      {rules.length > 0 && rules.length < MAX_SUGGESTION_RULES ? (
        <Button variant="outline" size="sm" className="self-start" onClick={handleAdd}>
          <Plus aria-hidden className="size-4" />
          {copy.add}
        </Button>
      ) : null}
      <p className="text-caption text-muted-foreground">{copy.max}</p>
    </div>
  )
}
