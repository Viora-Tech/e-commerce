'use client'

import type { CartDrawerConfig } from '@commerce/core/cart-upsell'
import { Input } from '@commerce/ui/shadcn/input'
import SwitchRow from '@/components/fields/switch-row'
import { cartUpsellIdeasContent } from '@/data/cart-upsell-ideas'
import { useCopy } from '@/hooks/use-copy'
import EditorField from './editor-field'
import type { ConfigPatch } from './editor-state'

type DeliveryDateFieldsProps = {
  delivery: CartDrawerConfig['delivery']
  onChange: (patch: ConfigPatch) => void
}

/** "Get it by Fri, 3 Jan" above Checkout: the switch and its words. */
export default function DeliveryDateFields({ delivery, onChange }: DeliveryDateFieldsProps) {
  // Hooks
  const { delivery: copy } = useCopy(cartUpsellIdeasContent)

  // Event handlers
  const handle = (patch: Partial<CartDrawerConfig['delivery']>) =>
    onChange((c) => ({ ...c, delivery: { ...c.delivery, ...patch } }))

  // Render logic
  return (
    <>
      <SwitchRow
        label={copy.label}
        description={copy.help}
        checked={delivery.enabled}
        onChange={(on) => handle({ enabled: on })}
      />
      {delivery.enabled ? (
        <EditorField id="cu-delivery-text" label={copy.text} help={copy.textHelp}>
          <Input
            id="cu-delivery-text"
            maxLength={80}
            value={delivery.text}
            onChange={(e) => handle({ text: e.target.value })}
          />
        </EditorField>
      ) : null}
    </>
  )
}
