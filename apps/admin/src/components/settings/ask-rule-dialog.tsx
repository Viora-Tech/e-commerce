'use client'

import { Trash2 } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import { Field, FieldDescription, FieldLabel } from '@commerce/ui/shadcn/field'
import { useState } from 'react'
import { toast } from 'sonner'
import { type ItemKind, itemTabs, loadPicked } from '@/components/discounts/pick-sources'
import OptionSelect from '@/components/landed-cost/option-select'
import ChoiceCard from '@/components/layout/choice-card'
import FormDialog from '@/components/layout/form-dialog'
import PickedField from '@/components/pickers/picked-field'
import { discountFormContent } from '@/data/discounts'
import { askRulesContent } from '@/data/returns'
import { useCopy, useLocale } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'
import AskRuleFields, { type AskRuleValue, lengthOk } from './ask-rule-fields'

export type AskRule = Awaited<ReturnType<typeof api.aftercare.listWarrantyRules>>['rules'][number]

type AskRuleDialogProps = {
  /** The rule to change; null adds one. */
  rule: AskRule | null
  brands: string[]
  /** The shop's exchanges switch. */
  exchangesOn: boolean
  onClose: () => void
  onSaved: () => void
}

type Kind = AskRule['kind']
const KINDS: readonly Kind[] = ['brand', 'collection', 'product']
const PICK_TAB: Record<Exclude<Kind, 'brand'>, ItemKind> = {
  collection: 'collections',
  product: 'products',
}

/**
 * Add or change one "What customers can ask for" rule: a brand, a collection or a product, and
 * whether a refund, an exchange and a warranty claim are allowed. Mounted while it is open; it
 * always sends both flags, so editing the warranty never resets them.
 */
export default function AskRuleDialog({
  rule,
  brands,
  exchangesOn,
  onClose,
  onSaved,
}: AskRuleDialogProps) {
  // Hooks
  const content = useCopy(askRulesContent)
  const { value: pickCopy } = useCopy(discountFormContent)
  const locale = useLocale()
  const [kind, setKind] = useState<Kind>(rule?.kind ?? 'brand')
  const [brand, setBrand] = useState(rule?.brand ?? brands[0] ?? '')
  const [productId, setProductId] = useState(rule?.productId ?? null)
  const [collectionId, setCollectionId] = useState(rule?.collectionId ?? null)
  const [value, setValue] = useState<AskRuleValue>({
    refund: rule?.refundAllowed ?? true,
    exchange: rule?.exchangeAllowed ?? true,
    length: String(rule ? (rule.length ?? 0) : 12),
    unit: rule?.unit ?? 'months',
    askSerial: rule?.askSerial ?? true,
  })

  // Event handlers
  const handleSubmit = async () => {
    const typed = Number(value.length)
    try {
      await api.aftercare.saveWarrantyRule({
        id: rule?.id,
        kind,
        brand: kind === 'brand' ? brand : null,
        productId: kind === 'product' ? productId : null,
        collectionId: kind === 'collection' ? collectionId : null,
        length: typed > 0 ? typed : null,
        unit: typed > 0 ? value.unit : null,
        askSerial: value.askSerial,
        refundAllowed: value.refund,
        // Kept as saved while the shop's exchanges are off, so turning them on brings it back.
        exchangeAllowed: value.exchange,
      })
      toast.success(copy.saved)
      onSaved()
    } catch (err) {
      toast.error(errorText(err, copy.failed))
    }
  }

  const handleRemove = async () => {
    if (!rule) return
    try {
      await api.aftercare.deleteWarrantyRule({ id: rule.id })
      toast.success(copy.removed)
      onSaved()
    } catch (err) {
      toast.error(errorText(err, copy.failed))
    }
  }

  // Render logic
  const copy = content.dialog
  const picked =
    kind === 'brand'
      ? brand !== ''
      : kind === 'product'
        ? productId !== null
        : collectionId !== null
  const ready = lengthOk(value.length) && picked
  // A brand no product carries any more still shows, so an old rule can be read and changed.
  const brandOptions = brand && !brands.includes(brand) ? [brand, ...brands] : brands
  const pickKind = kind === 'brand' ? null : PICK_TAB[kind]
  const pickedId = kind === 'product' ? productId : collectionId
  const tabs = itemTabs(pickCopy, locale)

  return (
    <FormDialog
      open
      onOpenChange={onClose}
      title={rule ? copy.edit : copy.add}
      submitLabel={copy.save}
      submitDisabled={!ready}
      onSubmit={handleSubmit}
      secondaryAction={
        rule ? (
          <Button type="button" variant="ghost" className="text-destructive" onClick={handleRemove}>
            <Trash2 data-icon="inline-start" aria-hidden="true" />
            {copy.remove}
          </Button>
        ) : undefined
      }
    >
      <div className="flex flex-col gap-5">
        <fieldset className="min-w-0">
          <legend className="sr-only">{copy.kindLabel}</legend>
          <div className="grid gap-2.5 sm:grid-cols-3">
            {KINDS.map((k) => (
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
        {pickKind === null ? (
          <Field>
            <FieldLabel htmlFor="ask-rule-brand">{copy.brand}</FieldLabel>
            {brandOptions.length > 0 ? (
              <OptionSelect
                id="ask-rule-brand"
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
            <p className="text-body font-medium text-ink-strong">
              {kind === 'product' ? copy.product : copy.collection}
            </p>
            <PickedField
              key={pickKind}
              single
              kind={pickKind}
              ids={pickedId ? [pickedId] : []}
              tabs={tabs.filter((t) => t.key === pickKind)}
              title={kind === 'product' ? copy.productTitle : copy.collectionTitle}
              search={kind === 'product' ? pickCopy.productSearch : pickCopy.collectionSearch}
              labels={{
                browse: copy.browse,
                nothingPicked: kind === 'product' ? copy.noProduct : copy.noCollection,
                remove: copy.removePicked,
              }}
              loadPicked={(_, ids) => loadPicked(pickKind, ids, pickCopy, locale)}
              onChange={({ ids }) =>
                kind === 'product' ? setProductId(ids[0] ?? null) : setCollectionId(ids[0] ?? null)
              }
            />
          </div>
        )}
        <AskRuleFields id="ask-rule" value={value} onChange={setValue} exchangesOn={exchangesOn} />
      </div>
    </FormDialog>
  )
}
