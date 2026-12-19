'use client'

import { useRouter } from 'next/navigation'
import { useState } from 'react'
import { toast } from 'sonner'
import LeaveGuard from '@/components/layout/leave-guard'
import PageColumns from '@/components/layout/page-columns'
import { quantityBreaksContent } from '@/data/quantity-breaks'
import { useCopy } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'
import { routes } from '@/lib/routes'
import DealConflictAlert, { type DealConflict } from './deal-conflict-alert'
import DealDetailsCard from './deal-details-card'
import {
  blankDeal,
  type DealErrors,
  type DealForm,
  errorsOf,
  formOf,
  type LoadedDeal,
  toInput,
} from './deal-form'
import DealHeader from './deal-header'
import DealScheduleCard from './deal-schedule-card'
import DealStatusCard from './deal-status-card'
import DealSummaryCard from './deal-summary-card'
import DealPreviewCard from './preview-card'
import DealProductsCard from './products-card'
import DealTiersCard from './tiers-card'

type DealEditorProps = {
  deal: LoadedDeal | null
  numbers: { orders: number; addedPaise: number } | null
  onSaved: () => void
}

/** The other live deal a refused save names; null for any other failure. */
const conflictOf = (err: unknown) =>
  (err as { data?: { conflict?: DealConflict } } | null)?.data?.conflict ?? null

/**
 * One deal (Figma "Edit deal"): its names, products, tiers and dates on the left; status, the live
 * preview and a summary on the right. A deal that would share a product with another live one is not
 * saved, and the page names that deal.
 */
export default function DealEditor({ deal, numbers, onSaved }: DealEditorProps) {
  // Hooks
  const copy = useCopy(quantityBreaksContent)
  const router = useRouter()
  const [start] = useState<DealForm>(() => (deal ? formOf(deal) : blankDeal()))
  const [form, setForm] = useState<DealForm>(start)
  const [errors, setErrors] = useState<DealErrors>({})
  const [conflict, setConflict] = useState<DealConflict | null>(null)
  const [saving, setSaving] = useState(false)

  // Event handlers
  const handleChange = (patch: Partial<DealForm>) => {
    const next = { ...form, ...patch }
    setForm(next)
    setConflict(null)
    // Once Save has found mistakes, each one clears as it is put right.
    if (Object.keys(errors).length > 0) setErrors(errorsOf(next, copy.errors))
  }
  const handleSave = async () => {
    const wrong = errorsOf(form, copy.errors)
    setErrors(wrong)
    if (Object.keys(wrong).length > 0) {
      toast.error(copy.deal.fix)
      return
    }
    setSaving(true)
    try {
      const { id } = await api.quantityBreaks.save({ id: deal?.id, deal: toInput(form) })
      toast.success(copy.deal.saved)
      if (deal) onSaved()
      else router.replace(routes.apps.page('quantity-breaks', 'deals', id))
    } catch (err) {
      const other = conflictOf(err)
      setConflict(other)
      toast.error(other ? copy.deal.conflictTitle : errorText(err, copy.deal.failed))
    } finally {
      setSaving(false)
    }
  }

  // Render logic
  const dirty = JSON.stringify(form) !== JSON.stringify(start)
  return (
    <div className="flex flex-col gap-5">
      <LeaveGuard when={dirty && !saving} />
      <DealHeader
        deal={deal}
        numbers={numbers}
        dirty={dirty}
        saving={saving}
        onSave={handleSave}
        onChanged={onSaved}
      />
      {conflict ? <DealConflictAlert conflict={conflict} /> : null}
      <PageColumns
        main={
          <>
            <DealDetailsCard form={form} errors={errors} onChange={handleChange} />
            <DealProductsCard form={form} error={errors.items} onChange={handleChange} />
            <DealTiersCard form={form} errors={errors} onChange={handleChange} />
            <DealScheduleCard form={form} error={errors.endsAt} onChange={handleChange} />
          </>
        }
        side={
          <>
            <DealStatusCard status={form.status} onChange={(status) => handleChange({ status })} />
            <DealPreviewCard form={form} />
            <DealSummaryCard form={form} numbers={numbers} />
          </>
        }
      />
    </div>
  )
}
