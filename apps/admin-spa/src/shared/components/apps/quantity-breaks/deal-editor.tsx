'use client'

import { Tabs, TabsList, TabsTrigger } from '@commerce/ui/shadcn/tabs'
import { useState } from 'react'
import { toast } from 'sonner'
import LeaveGuard from '@/components/layout/leave-guard'
import PageColumns from '@/components/layout/page-columns'
import { quantityBreaksContent } from '@/data/quantity-breaks'
import { quantityBreaksExtrasContent } from '@/data/quantity-breaks-extras'
import { useCopy } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'
import { useRouter } from '@/lib/navigation'
import { routes } from '@/lib/routes'
import AddonTab from './addon-tab'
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
import { type ExtrasErrors, extrasErrors } from './extras-form'
import GiftTab from './gift-tab'
import DealPreviewCard from './preview-card'
import DealProductsCard from './products-card'
import ResultsTab from './results-tab'
import TestTab from './test-tab'
import DealTiersCard from './tiers-card'

type DealEditorProps = {
  deal: LoadedDeal | null
  numbers: { orders: number; addedPaise: number } | null
  onSaved: () => void
}

const TABS = ['deal', 'gift', 'addon', 'test', 'results'] as const
type Tab = (typeof TABS)[number]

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
  const extrasCopy = useCopy(quantityBreaksExtrasContent)
  const router = useRouter()
  const [start] = useState<DealForm>(() => (deal ? formOf(deal) : blankDeal()))
  const [form, setForm] = useState<DealForm>(start)
  const [errors, setErrors] = useState<DealErrors>({})
  const [conflict, setConflict] = useState<DealConflict | null>(null)
  const [saving, setSaving] = useState(false)
  const [tab, setTab] = useState<Tab>('deal')
  const [extraErrors, setExtraErrors] = useState<ExtrasErrors>({})

  // Event handlers
  const handleChange = (patch: Partial<DealForm>) => {
    const next = { ...form, ...patch }
    setForm(next)
    setConflict(null)
    // Once Save has found mistakes, each one clears as it is put right.
    if (Object.keys(errors).length > 0) setErrors(errorsOf(next, copy.errors))
    if (Object.keys(extraErrors).length > 0) setExtraErrors(extrasOf(next))
  }
  const extrasOf = (f: DealForm) => extrasErrors(f.gift, f.addon, f.tiers, extrasCopy.errors)
  const handleSave = async () => {
    const wrong = errorsOf(form, copy.errors)
    const wrongExtras = extrasOf(form)
    setErrors(wrong)
    setExtraErrors(wrongExtras)
    if (Object.keys(wrongExtras).length > 0 && Object.keys(wrong).length === 0) {
      setTab(
        wrongExtras.gift || Object.keys(wrongExtras).some((k) => k.startsWith('gift'))
          ? 'gift'
          : 'addon',
      )
    }
    if (Object.keys(wrong).length > 0 || Object.keys(wrongExtras).length > 0) {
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

  const on = (t: Tab) =>
    (t === 'gift' && form.gift.enabled) ||
    (t === 'addon' && form.addon.enabled) ||
    (t === 'test' && deal?.abTest?.status === 'running')
  // Render logic
  const dirty = JSON.stringify(form) !== JSON.stringify(start)
  const shown = TABS.filter((t) => t !== 'results' || deal?.abTest)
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
      <Tabs value={tab} onValueChange={(v) => setTab(TABS.find((t) => t === v) ?? 'deal')}>
        <TabsList aria-label={extrasCopy.tabs.label} className="h-auto flex-wrap justify-start">
          {shown.map((t) => (
            <TabsTrigger key={t} value={t} className="gap-1.5">
              {extrasCopy.tabs[t]}
              {on(t) ? (
                <span className="rounded-full bg-primary/10 px-1.5 text-caption text-primary">
                  {extrasCopy.tabs.on}
                </span>
              ) : null}
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>
      <PageColumns
        main={
          tab === 'gift' ? (
            <GiftTab form={form} errors={extraErrors} onChange={handleChange} />
          ) : tab === 'addon' ? (
            <AddonTab form={form} errors={extraErrors} onChange={handleChange} />
          ) : tab === 'test' ? (
            <TestTab
              deal={deal}
              form={form}
              onChanged={onSaved}
              onSeeResults={() => setTab('results')}
            />
          ) : tab === 'results' && deal ? (
            <ResultsTab dealId={deal.id} onChanged={onSaved} />
          ) : (
            <>
              <DealDetailsCard form={form} errors={errors} onChange={handleChange} />
              <DealProductsCard form={form} error={errors.items} onChange={handleChange} />
              <DealTiersCard form={form} errors={errors} onChange={handleChange} />
              <DealScheduleCard form={form} error={errors.endsAt} onChange={handleChange} />
            </>
          )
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
