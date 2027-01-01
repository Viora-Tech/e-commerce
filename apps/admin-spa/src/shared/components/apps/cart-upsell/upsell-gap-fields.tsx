'use client'

import type { CartDrawerConfig } from '@commerce/core/cart-upsell'
import { Input } from '@commerce/ui/shadcn/input'
import SwitchRow from '@/components/fields/switch-row'
import { cartUpsellIdeasContent } from '@/data/cart-upsell-ideas'
import { useCopy } from '@/hooks/use-copy'
import EditorField from './editor-field'

type Upsells = CartDrawerConfig['upsells']

type UpsellGapFieldsProps = {
  upsells: Upsells
  onChange: (patch: Partial<Upsells>) => void
}

/** "Close the gap": the switch, and the heading the picks get while a reward is left. */
export default function UpsellGapFields({ upsells, onChange }: UpsellGapFieldsProps) {
  // Hooks
  const { gap: copy } = useCopy(cartUpsellIdeasContent)

  // Render logic
  return (
    <>
      <SwitchRow
        label={copy.label}
        description={copy.help}
        checked={upsells.closeGap}
        onChange={(on) => onChange({ closeGap: on })}
      />
      {upsells.closeGap ? (
        <EditorField id="cu-up-gap-title" label={copy.title} help={copy.titleHelp}>
          <Input
            id="cu-up-gap-title"
            maxLength={80}
            value={upsells.gapTitle}
            onChange={(e) => onChange({ gapTitle: e.target.value })}
          />
        </EditorField>
      ) : null}
    </>
  )
}
