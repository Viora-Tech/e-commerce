'use client'

import { volumetricWeightGrams } from '@commerce/core/parcel'
import { ArrowRight, TriangleAlertIcon } from '@commerce/ui/icons'
import { Alert, AlertDescription } from '@commerce/ui/shadcn/alert'
import { Field, FieldLabel } from '@commerce/ui/shadcn/field'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@commerce/ui/shadcn/select'
import { useId, useState } from 'react'
import { toast } from 'sonner'
import ConfirmDialog from '@/components/layout/confirm-dialog'
import { shippingPackagesContent } from '@/data/shipping-packages'
import { useCopy } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'
import type { SavedPackage } from './package-form'
import PackageSizeCard from './package-size-card'

type DeletePackageDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  saved: SavedPackage
  /** Every other package, the main one first. */
  others: SavedPackage[]
  onDeleted: () => void
}

/**
 * Figma "Delete a package products use": which package its products move to (the main one unless
 * changed), the size before and after, and a warning when the new one counts as lighter. A package
 * no product uses asks a plain question.
 */
export default function DeletePackageDialog({
  open,
  onOpenChange,
  saved,
  others,
  onDeleted,
}: DeletePackageDialogProps) {
  // Hooks
  const copy = useCopy(shippingPackagesContent)
  const selectId = useId()
  const [picked, setPicked] = useState<string | null>(null)

  // Helpers
  const movesTo = () => others.find((p) => p.id === picked) ?? others.find((p) => p.isMain)

  // Event handlers
  const handleConfirm = async () => {
    const target = movesTo()
    if (!target) return
    try {
      const { products } = await api.shipping.packages.delete({ id: saved.id, moveTo: target.id })
      toast.success(
        products > 0
          ? copy.done.moved(saved.name, copy.products(products), target.name)
          : copy.done.removed(saved.name),
      )
      onDeleted()
    } catch (err) {
      toast.error(errorText(err, copy.done.failed))
      throw err
    }
  }

  // Early returns
  const target = movesTo()
  if (!target) return null

  // Render logic
  const c = copy.remove
  const used = saved.products > 0
  const says = target.isMain ? c.toMain : c.toOther
  const lighter = volumetricWeightGrams(target) < volumetricWeightGrams(saved)
  return (
    <ConfirmDialog
      open={open}
      onOpenChange={onOpenChange}
      tone="destructive"
      title={c.title(saved.name)}
      body={used ? says(copy.products(saved.products), saved.products, target.name) : c.unused}
      confirmLabel={c.confirm}
      onConfirm={handleConfirm}
    >
      {used ? (
        <>
          <Field>
            <FieldLabel htmlFor={selectId}>{c.moveTo}</FieldLabel>
            <Select value={target.id} onValueChange={(id) => setPicked(id)}>
              <SelectTrigger id={selectId} className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  {others.map((p) => (
                    <SelectItem key={p.id} value={p.id}>
                      {p.isMain ? c.mainOption(p.name) : p.name}
                    </SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>
          </Field>
          <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-3">
            <PackageSizeCard caption={c.now} saved={saved} />
            <ArrowRight aria-hidden="true" className="size-4 text-muted-foreground" />
            <PackageSizeCard caption={c.after} saved={target} />
          </div>
          {lighter ? (
            <Alert tone="warning">
              <TriangleAlertIcon aria-hidden="true" />
              <AlertDescription className="text-warning">
                {target.isMain ? c.tooLittleMain : c.tooLittle(target.name)}
              </AlertDescription>
            </Alert>
          ) : null}
        </>
      ) : null}
    </ConfirmDialog>
  )
}
