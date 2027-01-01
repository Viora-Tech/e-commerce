'use client'

import { useState } from 'react'
import { toast } from 'sonner'
import SwitchRow from '@/components/fields/switch-row'
import DataCard from '@/components/layout/data-card'
import { cartUpsellSuggestionsContent } from '@/data/cart-upsell-suggestions'
import { useCopy } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'
import type { SuggestionsState } from './suggestions-types'

type Switches = SuggestionsState['switches']

type SuggestionsHowCardProps = { switches: Switches; onSaved: () => void }

/** The three switches. Each saves on its own, shows at once, and goes back if saving fails. */
export default function SuggestionsHowCard({ switches, onSaved }: SuggestionsHowCardProps) {
  // Hooks
  const { how: copy, failed } = useCopy(cartUpsellSuggestionsContent)
  const [value, setValue] = useState(switches)
  const [saving, setSaving] = useState(false)

  // Event handlers
  const handleChange = async (patch: Partial<Switches>) => {
    const before = value
    const next = { ...value, ...patch }
    setValue(next)
    setSaving(true)
    try {
      await api.cartUpsell.saveSuggestionSettings(next)
      onSaved()
    } catch (err) {
      setValue(before)
      toast.error(errorText(err, failed))
    } finally {
      setSaving(false)
    }
  }

  // Render logic
  return (
    <DataCard title={copy.title} className="h-auto" bodyClassName="flex flex-col gap-4">
      <SwitchRow
        label={copy.inBox}
        description={copy.inBoxHelp}
        checked={value.leaveOutInBox}
        disabled={saving}
        onChange={(leaveOutInBox) => handleChange({ leaveOutInBox })}
      />
      <SwitchRow
        label={copy.pastOrders}
        description={copy.pastOrdersHelp}
        checked={value.usePastOrders}
        disabled={saving}
        onChange={(usePastOrders) => handleChange({ usePastOrders })}
      />
      <SwitchRow
        label={copy.pickNew}
        description={copy.pickNewHelp}
        checked={value.pickNew}
        disabled={saving}
        onChange={(pickNew) => handleChange({ pickNew })}
      />
    </DataCard>
  )
}
