'use client'

import { Field, FieldDescription, FieldLabel } from '@commerce/ui/shadcn/field'
import { Switch } from '@commerce/ui/shadcn/switch'
import CourierAdvancedFields from '@/components/apps/shared/courier-advanced-fields'
import { delhiveryAppContent } from '@/data/delhivery'
import { useCopy } from '@/hooks/use-copy'

type ConnectAdvancedFieldsProps = {
  baseUrl: string
  expressMode: string
  webhookSecret: string
  onField: (key: string, value: string) => void
  open: boolean
  onOpenChange: (open: boolean) => void
}

/** The rarely-touched fields: the manual base URL override, Express quotes, and the webhook
 *  shared secret + URL. Collapsed by default so the guided fields above stay the whole story
 *  for a merchant who only needs the basics. */
export default function ConnectAdvancedFields({
  baseUrl,
  expressMode,
  webhookSecret,
  onField,
  open,
  onOpenChange,
}: ConnectAdvancedFieldsProps) {
  // Hooks
  const copy = useCopy(delhiveryAppContent).connect.advanced

  return (
    <CourierAdvancedFields
      providerId="delhivery"
      copy={copy}
      baseUrl={baseUrl}
      onField={onField}
      open={open}
      onOpenChange={onOpenChange}
      webhookSecret={webhookSecret}
    >
      <Field orientation="horizontal" className="justify-between">
        <div className="flex flex-col gap-1">
          <FieldLabel htmlFor="delhivery-expressMode" className="font-normal">
            {copy.expressLabel}
          </FieldLabel>
          <FieldDescription>{copy.expressHelp}</FieldDescription>
        </div>
        <Switch
          id="delhivery-expressMode"
          checked={expressMode === 'true'}
          onCheckedChange={(v) => onField('expressMode', v ? 'true' : 'false')}
        />
      </Field>
    </CourierAdvancedFields>
  )
}
