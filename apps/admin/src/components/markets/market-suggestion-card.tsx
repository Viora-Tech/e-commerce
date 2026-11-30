'use client'

import { Settings } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import { Popover, PopoverContent, PopoverTrigger } from '@commerce/ui/shadcn/popover'
import { useState } from 'react'
import { toast } from 'sonner'
import SwitchRow from '@/components/fields/switch-row'
import { marketsContent } from '@/data/markets'
import { useCopy } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'

type MarketSuggestionCardProps = {
  /** The saved setting (`store.preferences.markets.suggestMarket`). */
  suggestMarket: boolean
  canManage: boolean
}

/**
 * Settings for every market, behind a gear beside Graph view (Shopify's list has nothing under
 * the table): whether the online store offers a visitor the market of their country
 * ("Shopping from the UAE? Shop in AED"). The switch saves at once.
 */
export default function MarketSuggestionCard({
  suggestMarket,
  canManage,
}: MarketSuggestionCardProps) {
  // Hooks
  const content = useCopy(marketsContent)
  const [on, setOn] = useState(suggestMarket)
  const [saving, setSaving] = useState(false)

  // Event handlers
  const handleChange = async (next: boolean) => {
    setOn(next)
    setSaving(true)
    try {
      await api.markets.saveSettings({ suggestMarket: next })
      toast.success(next ? content.suggestion.on : content.suggestion.off)
    } catch (err) {
      setOn(!next)
      toast.error(errorText(err, content.suggestion.failed))
    } finally {
      setSaving(false)
    }
  }

  // Render logic
  const copy = content.suggestion

  return (
    <Popover>
      <PopoverTrigger
        render={
          <Button variant="outline" size="icon" aria-label={content.list.settings}>
            <Settings aria-hidden="true" />
          </Button>
        }
      />
      <PopoverContent align="end" sideOffset={8} className="w-96 max-w-[calc(100vw-2rem)] gap-3">
        <div className="flex flex-col gap-0.5">
          <p className="text-body font-medium text-popover-foreground">{copy.heading}</p>
          <p className="text-caption text-muted-foreground">{copy.body}</p>
        </div>
        <SwitchRow
          id="markets-suggest"
          label={copy.label}
          description={copy.help}
          checked={on}
          onChange={handleChange}
          disabled={!canManage || saving}
          weight="semibold"
        />
      </PopoverContent>
    </Popover>
  )
}
