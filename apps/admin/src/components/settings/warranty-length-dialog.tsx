'use client'

import { WARRANTY_LENGTH_MAX, WARRANTY_UNITS, type WarrantyUnit } from '@commerce/core/returns'
import { Checkbox } from '@commerce/ui/shadcn/checkbox'
import { Field, FieldDescription, FieldLabel } from '@commerce/ui/shadcn/field'
import { Input } from '@commerce/ui/shadcn/input'
import { useState } from 'react'
import { toast } from 'sonner'
import { itemTabs, loadPicked } from '@/components/discounts/pick-sources'
import OptionSelect from '@/components/landed-cost/option-select'
import ChoiceCard from '@/components/layout/choice-card'
import FormDialog from '@/components/layout/form-dialog'
import PickedField from '@/components/pickers/picked-field'
import { aftercareSettingsContent, warrantyLengthContent } from '@/data/aftercare-settings'
import { discountFormContent } from '@/data/discounts'
import { useCopy, useLocale } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'

export type WarrantyRule = Awaited<
  ReturnType<typeof api.aftercare.listWarrantyRules>
>['rules'][number]

type WarrantyLengthDialogProps = {
  /** The rule to change; null adds one. */
  rule: WarrantyRule | null
  brands: string[]
  onClose: () => void
  onSaved: () => void
}

type Unit = WarrantyUnit | 'none'
const UNITS: readonly Unit[] = [...WARRANTY_UNITS, 'none']

/** Add or change the warranty length of one brand or one product. Mounted while it is open. */
export default function WarrantyLengthDialog({
  rule,
  brands,
  onClose,
  onSaved,
}: WarrantyLengthDialogProps) {
  // Hooks
  const content = useCopy(warrantyLengthContent)
  const settings = useCopy(aftercareSettingsContent)
  const { value: pickCopy } = useCopy(discountFormContent)
  const locale = useLocale()
  const [kind, setKind] = useState<'brand' | 'product'>(rule?.kind ?? 'brand')
  const [brand, setBrand] = useState(rule?.brand ?? brands[0] ?? '')
  const [productId, setProductId] = useState(rule?.productId ?? null)
  const [length, setLength] = useState(String(rule?.length ?? 12))
  const [unit, setUnit] = useState<Unit>(rule ? (rule.unit ?? 'none') : 'months')
  const [askSerial, setAskSerial] = useState(rule?.askSerial ?? true)

  // Helpers
  const copy = content.dialog
  const typed = Number(length)
  const lengthOk =
    unit === 'none' || (Number.isInteger(typed) && typed >= 1 && typed <= WARRANTY_LENGTH_MAX)
  const ready = lengthOk && (kind === 'brand' ? brand !== '' : productId !== null)
  // A brand no product carries any more still shows, so an old rule can be read and changed.
  const brandOptions = brand && !brands.includes(brand) ? [brand, ...brands] : brands

  // Event handlers
  const handleSubmit = async () => {
    try {
      await api.aftercare.saveWarrantyRule({
        id: rule?.id,
        kind,
        brand: kind === 'brand' ? brand : null,
        productId: kind === 'product' ? productId : null,
        length: unit === 'none' ? null : typed,
        unit: unit === 'none' ? null : unit,
        askSerial,
      })
      toast.success(copy.saved)
      onSaved()
    } catch (err) {
      toast.error(errorText(err, content.failed))
    }
  }

  // Render logic
  return (
    <FormDialog
      open
      onOpenChange={onClose}
      title={rule ? copy.edit : copy.add}
      submitLabel={copy.save}
      submitDisabled={!ready}
      onSubmit={handleSubmit}
    >
      <div className="flex flex-col gap-5">
        <fieldset className="min-w-0">
          <legend className="sr-only">{copy.kindLabel}</legend>
          <div className="grid gap-2.5 sm:grid-cols-2">
            {(['brand', 'product'] as const).map((k) => (
              <ChoiceCard
                key={k}
                layout="row"
                showCheck
                label={copy.kinds[k].label}
                description={copy.kinds[k].hint}
                selected={kind === k}
                onSelect={() => setKind(k)}
              />
            ))}
          </div>
        </fieldset>
        {kind === 'brand' ? (
          <Field>
            <FieldLabel htmlFor="warranty-rule-brand">{copy.brand}</FieldLabel>
            {brandOptions.length > 0 ? (
              <OptionSelect
                id="warranty-rule-brand"
                options={brandOptions}
                labels={Object.fromEntries(brandOptions.map((b) => [b, b]))}
                value={brand}
                onChange={setBrand}
              />
            ) : (
              <FieldDescription>{copy.noBrands}</FieldDescription>
            )}
          </Field>
        ) : (
          <div className="flex flex-col gap-2">
            <p className="text-body font-medium text-ink-strong">{copy.product}</p>
            <PickedField
              single
              kind="products"
              ids={productId ? [productId] : []}
              tabs={itemTabs(pickCopy, locale).slice(0, 1)}
              title={copy.pickTitle}
              search={pickCopy.productSearch}
              labels={{
                browse: copy.browse,
                nothingPicked: copy.nothing,
                remove: copy.removeProduct,
              }}
              loadPicked={(_, ids) => loadPicked('products', ids, pickCopy, locale)}
              onChange={({ ids }) => setProductId(ids[0] ?? null)}
            />
          </div>
        )}
        <div className="flex flex-col gap-2">
          <div className="flex items-end gap-2">
            {unit === 'none' ? null : (
              <Field className="max-w-28">
                <FieldLabel htmlFor="warranty-rule-length">{copy.length}</FieldLabel>
                <Input
                  id="warranty-rule-length"
                  type="number"
                  inputMode="numeric"
                  min={1}
                  max={WARRANTY_LENGTH_MAX}
                  value={length}
                  aria-invalid={!lengthOk}
                  onChange={(e) => setLength(e.target.value)}
                />
              </Field>
            )}
            <Field className="max-w-44">
              <FieldLabel
                htmlFor="warranty-rule-unit"
                className={unit === 'none' ? undefined : 'sr-only'}
              >
                {unit === 'none' ? copy.length : copy.unit}
              </FieldLabel>
              <OptionSelect<Unit>
                id="warranty-rule-unit"
                options={UNITS}
                labels={{ ...settings.warranty.units, none: content.noWarranty }}
                value={unit}
                onChange={setUnit}
              />
            </Field>
          </div>
          <FieldDescription>{copy.hint}</FieldDescription>
        </div>
        {unit === 'none' ? null : (
          <Field orientation="horizontal">
            <Checkbox
              id="warranty-rule-serial"
              checked={askSerial}
              onCheckedChange={(v) => setAskSerial(v === true)}
            />
            <FieldLabel htmlFor="warranty-rule-serial" className="font-normal">
              {copy.serial}
            </FieldLabel>
          </Field>
        )}
      </div>
    </FormDialog>
  )
}
