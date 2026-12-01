'use client'

import { Field, FieldDescription, FieldLabel } from '@commerce/ui/shadcn/field'
import { RadioGroup, RadioGroupItem } from '@commerce/ui/shadcn/radio-group'
import MarketsSection from '@/components/markets/markets-section'
import { onlineStoreContent } from '@/data/online-store'
import { useCopy, useFormat } from '@/hooks/use-copy'

type PageVisibilityCardProps = {
  visible: boolean
  /** When the saved page went live, for Shopify's "As of …" under Visible. */
  publishedAt: Date | string | null
  onChange: (visible: boolean) => void
}

/** Shopify's page Visibility: the label above, Visible ("As of" its date) or Hidden. */
export default function PageVisibilityCard({
  visible,
  publishedAt,
  onChange,
}: PageVisibilityCardProps) {
  // Hooks
  const {
    form: { visibility: copy },
  } = useCopy(onlineStoreContent)
  const fmt = useFormat()

  // Render logic
  return (
    <MarketsSection title={copy.heading} size="side" className="p-4">
      <RadioGroup
        value={visible ? 'visible' : 'hidden'}
        onValueChange={(v) => onChange(v === 'visible')}
      >
        {(['visible', 'hidden'] as const).map((option) => (
          <Field key={option} orientation="horizontal" className="items-start">
            <RadioGroupItem id={`page-visibility-${option}`} value={option} />
            <div className="flex flex-col gap-0.5">
              <FieldLabel htmlFor={`page-visibility-${option}`} className="font-normal">
                {copy[option]}
              </FieldLabel>
              {option === 'visible' && visible && publishedAt ? (
                <FieldDescription>{copy.asOf(fmt.dateTime(publishedAt))}</FieldDescription>
              ) : null}
            </div>
          </Field>
        ))}
      </RadioGroup>
    </MarketsSection>
  )
}
