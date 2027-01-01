'use client'

import { Field, FieldGroup, FieldTitle } from '@commerce/ui/shadcn/field'
import { useId, useState } from 'react'
import { toast } from 'sonner'
import SwitchRow from '@/components/fields/switch-row'
import FormDialog from '@/components/layout/form-dialog'
import { shippingPackagesContent } from '@/data/shipping-packages'
import { useCopy } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'
import CourierWeightPanel from './courier-weight-panel'
import PackageField from './package-field'
import {
  heightText,
  type PackageFormError,
  type PackageFormValues,
  packageDims,
  packageForm,
  readPackageForm,
  type SavedPackage,
} from './package-form'
import PackageTypeTiles from './package-type-tiles'

type PackageDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** The package to edit; null adds a new one. */
  saved: SavedPackage | null
  /** The shop has no package yet: this one will be the main one. */
  first: boolean
  onSaved: () => void
}

/**
 * Figma "Edit package" / "Add package": type, name, size with the weight a courier counts for it,
 * packing weight, cost and "Use as main". Give it a new `key` per opening: it keeps what is typed.
 */
export default function PackageDialog({
  open,
  onOpenChange,
  saved,
  first,
  onSaved,
}: PackageDialogProps) {
  // Hooks
  const copy = useCopy(shippingPackagesContent)
  const id = useId()
  const [start] = useState(() => packageForm(saved, first))
  const [form, setForm] = useState(start)
  /** Errors show once Save was pressed, then follow what is typed. */
  const [checked, setChecked] = useState(false)

  // Helpers
  const patch = (next: Partial<PackageFormValues>) => setForm((f) => ({ ...f, ...next }))
  const wrong = (field: PackageFormError) =>
    !checked || !readPackageForm(form).errors.includes(field)
      ? undefined
      : field === 'length' || field === 'width' || field === 'height'
        ? copy.errors.size
        : copy.errors[field]

  // Event handlers
  const handleSubmit = async () => {
    const { errors, data } = readPackageForm(form)
    if (!data) {
      setChecked(true)
      document.getElementById(`${id}-${errors[0]}`)?.focus()
      return
    }
    try {
      if (saved) await api.shipping.packages.update({ id: saved.id, data })
      else await api.shipping.packages.create(data)
    } catch (err) {
      toast.error(errorText(err, copy.done.failed))
      return
    }
    toast.success(saved ? copy.done.saved(data.name) : copy.done.added(data.name))
    onOpenChange(false)
    onSaved()
  }

  // Render logic
  const c = copy.form
  const lockedMain = saved?.isMain === true || (!saved && first)
  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={saved ? c.editTitle : c.addTitle}
      submitLabel={saved ? c.save : copy.add}
      dirty={JSON.stringify(form) !== JSON.stringify(start)}
      onSubmit={handleSubmit}
    >
      <FieldGroup>
        <Field>
          <FieldTitle id={`${id}-type`}>{c.type}</FieldTitle>
          <PackageTypeTiles
            labelledBy={`${id}-type`}
            value={form.kind}
            onChange={(kind) => patch({ kind })}
          />
        </Field>
        <PackageField
          id={`${id}-name`}
          label={c.name}
          value={form.name}
          onChange={(name) => patch({ name })}
          placeholder={c.namePlaceholder}
          maxLength={60}
          error={wrong('name')}
        />
        <div className="grid grid-cols-3 items-start gap-3">
          <PackageField
            id={`${id}-length`}
            label={c.length}
            value={form.length}
            onChange={(length) => patch({ length })}
            keys="decimal"
            error={wrong('length')}
          />
          <PackageField
            id={`${id}-width`}
            label={c.width}
            value={form.width}
            onChange={(width) => patch({ width })}
            keys="decimal"
            error={wrong('width')}
          />
          <PackageField
            id={`${id}-height`}
            label={c.height}
            value={heightText(form)}
            onChange={(height) => patch({ height })}
            keys="decimal"
            disabled={form.kind === 'envelope'}
            error={wrong('height')}
          />
        </div>
        <CourierWeightPanel dims={packageDims(form)} />
        <div className="grid grid-cols-2 items-start gap-3">
          <PackageField
            id={`${id}-weight`}
            label={c.weight}
            value={form.weight}
            onChange={(weight) => patch({ weight })}
            keys="numeric"
            hint={c.weightHelp}
            error={wrong('weight')}
          />
          <PackageField
            id={`${id}-cost`}
            label={c.cost}
            value={form.cost}
            onChange={(cost) => patch({ cost })}
            keys="decimal"
            placeholder={copy.noCost}
            hint={c.costHelp}
            error={wrong('cost')}
          />
        </div>
        <SwitchRow
          label={c.useAsMain}
          description={saved?.isMain ? c.isMain : lockedMain ? c.firstIsMain : c.useAsMainHelp}
          checked={form.main}
          onChange={(main) => patch({ main })}
          disabled={lockedMain}
        />
      </FieldGroup>
    </FormDialog>
  )
}
