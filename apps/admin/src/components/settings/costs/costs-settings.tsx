'use client'

import { permissions } from '@commerce/core/permissions'
import { type GatewayRateId, STANDARD_METHOD_FEES } from '@commerce/core/profit'
import { parseRupees } from '@commerce/money'
import { CreditCard, MessageSquare, ReceiptIcon, Truck } from '@commerce/ui/icons'
import { type ReactNode, useState } from 'react'
import { toast } from 'sonner'
import SaveBar from '@/components/layout/save-bar'
import SectionPageSkeleton from '@/components/layout/section-page-skeleton'
import SettingsCard from '@/components/settings/settings-card'
import SettingsDrill from '@/components/settings/settings-drill'
import SettingsDrillPanel from '@/components/settings/settings-drill-panel'
import SettingsSectionsHome from '@/components/settings/settings-sections-home'
import { SETTINGS_SKELETON_ROWS } from '@/components/settings/settings-skeleton-rows'
import LoadFailed from '@/components/states/load-failed'
import { profitCostsContent } from '@/data/profit-costs'
import { settingsContent } from '@/data/settings'
import { settingsRowsContent } from '@/data/settings-rows'
import { useCopy, useFormat } from '@/hooks/use-copy'
import { useLoad } from '@/hooks/use-load'
import { usePermissions } from '@/hooks/use-permissions'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'
import CostAmountCard from './cost-amount-card'
import {
  type Form,
  feeCards,
  filled,
  formOf,
  MAX_MESSAGE_PAISE,
  rateLine,
  savedFees,
  switchedOnRates,
  tableText,
  toRate,
  type View,
} from './costs-form'
import FeeRateRow, { type FeeRateText } from './fee-rate-row'
import GatewayFeesPanel from './gateway-fees-panel'

/** Each row's icon tile on the first screen, by row id. */
const ICONS: Record<string, ReactNode> = {
  methods: <CreditCard />,
  delivery: <Truck />,
  messages: <MessageSquare />,
  'cod-fee': <ReceiptIcon />,
}

/** Each row's quiet line key in `settingsRowsContent.costs`, by row id. */
const HINTS: Record<string, 'gatewaysHint' | 'deliveryHint' | 'messagesHint' | 'codHint'> = {
  methods: 'gatewaysHint',
  delivery: 'deliveryHint',
  messages: 'messagesHint',
  'cod-fee': 'codHint',
}

const COD = 'cod'

/**
 * Settings › Costs for profit, Shopify-style (#147): rows for the payment gateway fees used
 * until the gateway reports the actual fee (one card per gateway), the default delivery cost,
 * the message charge and the courier's cash on delivery fee, each opening in place (`?open=`).
 */
export default function CostsSettings() {
  // Hooks
  const copy = useCopy(profitCostsContent)
  const rowsCopy = useCopy(settingsRowsContent)
  const fmt = useFormat()
  const { general } = useCopy(settingsContent)
  const { hasPermission } = usePermissions()
  const [view, setView] = useState<View | null>(null)
  const [form, setForm] = useState<Form | null>(null)
  const [busy, setBusy] = useState(false)

  const { failed, retry } = useLoad(async () => {
    const v = await api.profitCosts.get()
    setView(v)
    setForm(formOf(v))
    return v
  })

  // Helpers
  const nameOf = (id: string) =>
    id === COD
      ? copy.cod.label
      : (copy.methods.names[id] ??
        copy.methodNames[id] ??
        `${id.charAt(0).toUpperCase()}${id.slice(1)}`)
  const patch = (next: (f: Form) => Form) => setForm((f) => (f ? next(f) : f))

  // Event handlers
  const handleSave = async () => {
    if (!view || !form) return
    const fees = savedFees(view, form)
    if (!fees.ok) {
      const { gateway, rateId } = fees.where
      toast.error(
        copy.invalid(
          rateId ? `${nameOf(gateway)}, ${copy.methods.names[rateId] ?? rateId}` : nameOf(gateway),
        ),
      )
      return
    }
    const codFee = toRate(form.cod)
    if (codFee === undefined) {
      toast.error(copy.invalid(nameOf(COD)))
      return
    }
    const defaultDeliveryPaise = parseRupees(form.delivery)
    if (defaultDeliveryPaise === null) {
      toast.error(copy.delivery.invalid)
      return
    }
    const messagePerShipmentPaise = parseRupees(form.messages)
    if (messagePerShipmentPaise === null || messagePerShipmentPaise > MAX_MESSAGE_PAISE) {
      toast.error(copy.messages.invalid)
      return
    }
    setBusy(true)
    try {
      const costs = await api.profitCosts.save({
        methodFees: view.costs.methodFees,
        gatewayMethodFees: fees.gatewayMethodFees,
        gatewayFees: fees.gatewayFees,
        codFee,
        defaultDeliveryPaise,
        messagePerShipmentPaise,
      })
      const next = { ...view, costs }
      setView(next)
      setForm(formOf(next))
      toast.success(copy.saved)
    } catch (err) {
      toast.error(errorText(err, copy.failed))
    } finally {
      setBusy(false)
    }
  }
  const handleDiscard = () => {
    if (view) setForm(formOf(view))
  }
  const handleStandardRates = (gateway: string) =>
    patch((f) => ({
      ...f,
      tables: { ...f.tables, [gateway]: tableText(gateway, STANDARD_METHOD_FEES) },
    }))
  const handleRateChange = (gateway: string, id: GatewayRateId, value: FeeRateText) =>
    patch((f) => ({
      ...f,
      tables: { ...f.tables, [gateway]: { ...f.tables[gateway], [id]: value } },
    }))
  const handleFlatChange = (id: string, value: FeeRateText) =>
    patch((f) => ({ ...f, gateways: { ...f.gateways, [id]: value } }))

  // Render logic
  const canManage = hasPermission(permissions.SETTINGS_MANAGE)
  const dirty = !!view && !!form && JSON.stringify(form) !== JSON.stringify(formOf(view))
  const gstLine = view?.gstClaimable ? copy.delivery.gstClaimable : copy.delivery.gstNotClaimable
  const deliveryPaise = form ? parseRupees(form.delivery) : null
  const messagesPaise = form ? parseRupees(form.messages) : null
  const cards = view ? feeCards(view) : []
  const onRows = form ? switchedOnRates(cards, form) : []
  const rows =
    view && form
      ? [
          {
            id: 'methods',
            title: copy.methods.heading,
            help: copy.methods.help,
            value:
              onRows.length === 0
                ? rowsCopy.costs.noGateways
                : rowsCopy.costs.ratesSet(onRows.filter(filled).length, onRows.length),
          },
          {
            id: 'delivery',
            title: copy.delivery.heading,
            help: copy.delivery.help,
            value: deliveryPaise === null ? rowsCopy.needsFix : fmt.money(deliveryPaise),
          },
          {
            id: 'messages',
            title: copy.messages.heading,
            help: copy.messages.help,
            value:
              messagesPaise === null || messagesPaise > MAX_MESSAGE_PAISE
                ? rowsCopy.needsFix
                : fmt.money(messagesPaise),
          },
          ...(view.codOn
            ? [
                {
                  id: 'cod-fee',
                  title: copy.cod.heading,
                  help: copy.cod.help,
                  value: rateLine(form.cod, fmt.money) ?? rowsCopy.notSet,
                },
              ]
            : []),
        ]
      : []

  return (
    <div className="flex flex-col gap-4">
      <SaveBar
        open={dirty}
        message={general.unsaved}
        saveLabel={copy.save}
        discardLabel={general.discard}
        onSave={handleSave}
        onDiscard={handleDiscard}
        saving={busy}
      />
      {failed && !view ? (
        <LoadFailed failed={failed} onRetry={retry} />
      ) : !view || !form ? (
        <SectionPageSkeleton rows={SETTINGS_SKELETON_ROWS.costs} />
      ) : (
        <SettingsDrill
          rows={rows}
          home={
            <SettingsSectionsHome
              sections={[
                {
                  id: 'costs-profit',
                  heading: rowsCopy.costs.heading,
                  rows: rows.map((row) => ({
                    id: row.id,
                    title: row.title,
                    value: row.value,
                    icon: ICONS[row.id],
                    hint: rowsCopy.costs[HINTS[row.id] ?? 'gatewaysHint'],
                  })),
                },
              ]}
            />
          }
          backLabel={copy.title}
          header={{
            title: copy.title,
            subtitle: copy.intro,
          }}
        >
          <SettingsDrillPanel id="methods">
            <GatewayFeesPanel
              view={view}
              form={form}
              cards={cards}
              nameOf={nameOf}
              disabled={!canManage || busy}
              canManage={canManage}
              onRateChange={handleRateChange}
              onFlatChange={handleFlatChange}
              onStandardRates={handleStandardRates}
            />
          </SettingsDrillPanel>
          <SettingsDrillPanel id="delivery">
            <CostAmountCard
              id="delivery-cost"
              inputId="default-delivery"
              label={copy.delivery.label}
              note={gstLine}
              value={form.delivery}
              disabled={!canManage || busy}
              onChange={(delivery) => patch((f) => ({ ...f, delivery }))}
            />
          </SettingsDrillPanel>
          <SettingsDrillPanel id="messages">
            <CostAmountCard
              id="message-charge"
              inputId="message-charge-input"
              label={copy.messages.label}
              note={gstLine}
              value={form.messages}
              disabled={!canManage || busy}
              onChange={(messages) => patch((f) => ({ ...f, messages }))}
            />
          </SettingsDrillPanel>
          {view.codOn ? (
            <SettingsDrillPanel id="cod-fee">
              <SettingsCard>
                <FeeRateRow
                  id="fee-cod"
                  label={copy.cod.label}
                  value={form.cod}
                  disabled={!canManage || busy}
                  onChange={(cod) => patch((f) => ({ ...f, cod }))}
                />
              </SettingsCard>
            </SettingsDrillPanel>
          ) : null}
        </SettingsDrill>
      )}
    </div>
  )
}
