'use client'

import { type CartDrawerConfig, PAYMENT_ICONS } from '@commerce/core/cart-upsell'
import { Checkbox } from '@commerce/ui/shadcn/checkbox'
import { Input } from '@commerce/ui/shadcn/input'
import { cartUpsellContent } from '@/data/cart-upsell'
import { useCopy } from '@/hooks/use-copy'
import DeliveryDateFields from './delivery-date-fields'
import EditorField from './editor-field'
import type { ConfigPatch } from './editor-state'

type FooterKey = 'discountCode' | 'savings' | 'subtotal' | 'trust' | 'paymentIcons' | 'checkout'

type PanelFooterProps = {
  section: FooterKey
  config: CartDrawerConfig
  onChange: (patch: ConfigPatch) => void
}

type Footer = CartDrawerConfig['footer']
type TextKey = 'codeLinkText' | 'savingsText' | 'trustText' | 'checkoutText' | 'note'

/** The words each footer section takes. */
const FIELDS: Record<FooterKey, TextKey[]> = {
  discountCode: ['codeLinkText'],
  savings: ['savingsText'],
  subtotal: ['note'],
  trust: ['trustText'],
  paymentIcons: [],
  checkout: ['checkoutText'],
}

/** A footer section's settings: its words, or which payment icons show. */
export default function PanelFooter({ section, config, onChange }: PanelFooterProps) {
  // Hooks
  const { fields: copy } = useCopy(cartUpsellContent)

  // Event handlers
  const handleText = (key: TextKey, value: string) =>
    onChange((c) => ({ ...c, footer: { ...c.footer, [key]: value } }))

  const handleIcon = (icon: Footer['paymentIcons'][number], on: boolean) =>
    onChange((c) => ({
      ...c,
      footer: {
        ...c.footer,
        paymentIcons: PAYMENT_ICONS.filter((p) =>
          p === icon ? on : c.footer.paymentIcons.includes(p),
        ),
      },
    }))

  // Render logic
  return (
    <div className="flex flex-col gap-4">
      {FIELDS[section].map((key) => (
        <EditorField
          key={key}
          id={`cu-${key}`}
          label={copy[key]}
          help={key === 'savingsText' ? copy.savingsHelp : undefined}
        >
          <Input
            id={`cu-${key}`}
            maxLength={120}
            value={config.footer[key]}
            onChange={(e) => handleText(key, e.target.value)}
          />
        </EditorField>
      ))}
      {section === 'paymentIcons' ? (
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1 text-body">{copy.paymentIcons}</legend>
          {PAYMENT_ICONS.map((p) => (
            <div key={p} className="flex items-center gap-2">
              <Checkbox
                id={`cu-icon-${p}`}
                checked={config.footer.paymentIcons.includes(p)}
                onCheckedChange={(on) => handleIcon(p, on === true)}
              />
              <label htmlFor={`cu-icon-${p}`} className="text-body">
                {copy.paymentNames[p]}
              </label>
            </div>
          ))}
        </fieldset>
      ) : null}
      {section === 'checkout' ? (
        <p className="text-caption text-muted-foreground">{copy.alwaysOn}</p>
      ) : null}
      {section === 'checkout' ? (
        <DeliveryDateFields delivery={config.delivery} onChange={onChange} />
      ) : null}
    </div>
  )
}
