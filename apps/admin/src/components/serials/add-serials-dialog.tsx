'use client'

import { Printer } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import { Field, FieldLabel } from '@commerce/ui/shadcn/field'
import { useState } from 'react'
import { toast } from 'sonner'
import LocationSelect, { type StoreLocation } from '@/components/inventory/location-select'
import FormDialog from '@/components/layout/form-dialog'
import { serialStickersContent } from '@/data/serial-stickers'
import { serialAddContent } from '@/data/serials'
import { useCopy } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'
import RefusedSerials from './refused-serials'
import SerialListField, { serialsIn } from './serial-list-field'
import TrackedProductPicker from './tracked-product-picker'
import TrackedProductRow, { type TrackedVariant } from './tracked-product-row'

type AddSerialsDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Where the units are; asked only with more than one. */
  locations: StoreLocation[]
  /** Opened from a product with serials missing: no need to pick it again. */
  product?: TrackedVariant | undefined
  /** Some were added: the list behind reads again. */
  onAdded: () => void
  /** The boxes have no serial of their own: make numbers for this product instead. */
  onMake: (product: TrackedVariant) => void
}

/** The most serials one call takes. */
const PER_CALL = 1000

/**
 * "Add serials" for units already on the shelf: pick the product, then scan or paste. What was
 * refused stays in the box with the reason under it, so it can be put right and sent again.
 */
export default function AddSerialsDialog({
  open,
  onOpenChange,
  locations,
  product: preset,
  onAdded,
  onMake,
}: AddSerialsDialogProps) {
  // Hooks
  const copy = useCopy(serialAddContent)
  const stickers = useCopy(serialStickersContent)
  const [picked, setPicked] = useState<TrackedVariant | null>(null)
  const [locationId, setLocationId] = useState(
    () => (locations.find((l) => l.fulfilsOnlineOrders) ?? locations[0])?.id,
  )
  const [text, setText] = useState('')
  const [refused, setRefused] = useState<{ serial: string; message: string }[]>([])

  // Event handlers
  const handleOpenChange = (next: boolean) => {
    if (!next) {
      setPicked(null)
      setText('')
      setRefused([])
    }
    onOpenChange(next)
  }
  const handleMake = (product: TrackedVariant) => {
    handleOpenChange(false)
    onMake(product)
  }
  const handleSubmit = async () => {
    const product = preset ?? picked
    const { serials } = serialsIn(text)
    if (!product || serials.length === 0) return
    const notAdded: { serial: string; message: string }[] = []
    let added = 0
    try {
      for (let i = 0; i < serials.length; i += PER_CALL) {
        const r = await api.serials.add({
          variantId: product.variantId,
          serials: serials.slice(i, i + PER_CALL),
          locationId,
        })
        added += r.added.length
        notAdded.push(...r.refused)
      }
    } catch (err) {
      toast.error(errorText(err, copy.failed))
      if (added > 0) onAdded()
      return
    }
    if (added > 0) {
      toast.success(copy.done(added))
      onAdded()
    }
    if (notAdded.length === 0) {
      handleOpenChange(false)
      return
    }
    setRefused(notAdded)
    setText(notAdded.map((r) => r.serial).join('\n'))
  }

  // Render logic
  const product = preset ?? picked
  const { serials } = serialsIn(text)

  return (
    <FormDialog
      open={open}
      onOpenChange={handleOpenChange}
      title={copy.title}
      description={copy.body}
      submitLabel={copy.submit}
      cancelLabel={refused.length > 0 ? copy.close : copy.cancel}
      submitDisabled={!product || serials.length === 0}
      dirty={text.trim() !== '' && refused.length === 0}
      onSubmit={handleSubmit}
      secondaryAction={
        product && product.missing > 0 && refused.length === 0 ? (
          <Button type="button" variant="ghost" onClick={() => handleMake(product)}>
            <Printer data-icon="inline-start" aria-hidden="true" />
            {stickers.open}
          </Button>
        ) : null
      }
    >
      <div className="flex min-w-0 flex-col gap-4">
        {product ? (
          <div className="flex items-center gap-3 rounded-lg border border-border p-3">
            <TrackedProductRow product={product} />
            {preset ? null : (
              <Button type="button" variant="outline" size="sm" onClick={() => setPicked(null)}>
                {copy.change}
              </Button>
            )}
          </div>
        ) : (
          <TrackedProductPicker onPick={setPicked} />
        )}
        {locations.length > 1 && locationId ? (
          <Field>
            <FieldLabel htmlFor="serials-location">{copy.location}</FieldLabel>
            <LocationSelect
              id="serials-location"
              locations={locations}
              value={locationId}
              onChange={setLocationId}
              className="w-full"
            />
          </Field>
        ) : null}
        {product ? (
          <SerialListField
            key={product.variantId}
            id="serials-list"
            label={copy.list}
            value={text}
            onChange={setText}
            autoFocus
          />
        ) : null}
        <RefusedSerials refused={refused} />
      </div>
    </FormDialog>
  )
}
