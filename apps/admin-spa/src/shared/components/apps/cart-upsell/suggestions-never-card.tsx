'use client'

import { Plus, X } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import { useState } from 'react'
import { toast } from 'sonner'
import { itemTabs } from '@/components/discounts/pick-sources'
import DataCard from '@/components/layout/data-card'
import ResourcePickDialog from '@/components/pickers/resource-pick-dialog'
import { cartUpsellSuggestionsContent } from '@/data/cart-upsell-suggestions'
import { discountFormContent } from '@/data/discounts'
import { useCopy, useLocale } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'
import type { SuggestionsState } from './suggestions-types'

type SuggestionsNeverCardProps = { never: SuggestionsState['never']; onSaved: () => void }

/** Products the cart never suggests: chips with a remove button, and the product picker. */
export default function SuggestionsNeverCard({ never, onSaved }: SuggestionsNeverCardProps) {
  // Hooks
  const { never: copy, failed } = useCopy(cartUpsellSuggestionsContent)
  const { value: picker } = useCopy(discountFormContent)
  const locale = useLocale()
  const [open, setOpen] = useState(false)
  const [saving, setSaving] = useState(false)

  // Event handlers
  const handleSave = async (productIds: string[]) => {
    setOpen(false)
    setSaving(true)
    try {
      await api.cartUpsell.saveNeverSuggest({ productIds })
      onSaved()
    } catch (err) {
      toast.error(errorText(err, failed))
    } finally {
      setSaving(false)
    }
  }

  // Render logic
  const ids = never.map((n) => n.id)
  return (
    <DataCard title={copy.title} subtitle={copy.body} className="h-auto">
      <div className="flex flex-wrap items-center gap-2">
        {never.map((n) => (
          <span
            key={n.id}
            className="inline-flex h-8 max-w-full items-center rounded-md border border-border bg-card pl-2.5 text-body text-foreground"
          >
            <span className="truncate">{n.title}</span>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={copy.remove(n.title)}
              disabled={saving}
              onClick={() => handleSave(ids.filter((id) => id !== n.id))}
            >
              <X aria-hidden />
            </Button>
          </span>
        ))}
        <Button variant="outline" size="sm" loading={saving} onClick={() => setOpen(true)}>
          <Plus aria-hidden />
          {copy.add}
        </Button>
      </div>
      <ResourcePickDialog
        open={open}
        title={copy.pickTitle}
        tabs={itemTabs(picker, locale).slice(0, 1)}
        selected={{ tab: 'products', ids }}
        onClose={() => setOpen(false)}
        onDone={(result) => handleSave(result.ids)}
      />
    </DataCard>
  )
}
