'use client'

import { RETURN_REASONS, type ReturnPolicy, type ReturnReason } from '@commerce/core/returns'
import { CheckIcon, ClipboardList, CreditCard, RotateCcw } from '@commerce/ui/icons'
import { Input } from '@commerce/ui/shadcn/input'
import { useState } from 'react'
import { toast } from 'sonner'
import SwitchRow from '@/components/fields/switch-row'
import SaveBar from '@/components/layout/save-bar'
import SectionPageSkeleton from '@/components/layout/section-page-skeleton'
import ChoiceList from '@/components/returns/choice-list'
import { SETTINGS_SKELETON_ROWS } from '@/components/settings/settings-skeleton-rows'
import LoadFailed from '@/components/states/load-failed'
import { returnRequestSwitchesContent, returnSettingsContent, returnsContent } from '@/data/returns'
import { settingsContent } from '@/data/settings'
import { settingsRowsContent } from '@/data/settings-rows'
import { useCopy } from '@/hooks/use-copy'
import { useLoad } from '@/hooks/use-load'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'
import AskRulesCard from './ask-rules-card'
import ExchangeSettingsCard from './exchange-settings-card'
import GoogleReturnsCard from './google-returns-card'
import RefundFeeCard from './refund-fee-card'
import ReturnCustomReasons from './return-custom-reasons'
import ReturnsRulesCard from './returns-rules-card'
import SelfServiceCard from './self-service-card'
import SettingsCard from './settings-card'
import SettingsDrill from './settings-drill'
import SettingsDrillPanel from './settings-drill-panel'
import SettingsRow from './settings-row'
import SettingsSectionsHome from './settings-sections-home'
import WarrantySettingsCard from './warranty-settings-card'

/** The on/off rules under "Let customers ask for returns online", in the Figma order. */
const REQUEST_SWITCHES = ['reviewEvery', 'onePerOrder', 'unboxingVideo', 'showLink'] as const

const clampDays = (raw: string): number => {
  const n = Math.round(Number(raw))
  return Number.isFinite(n) ? Math.min(90, Math.max(1, n)) : 7
}

/**
 * Settings → Returns, Shopify-style (#147): rows for online requests (window, auto restock), the
 * reasons, auto-approval and the refund default, each opening in place, with the Exchanges and
 * Warranty claims cards between them on the first screen (owner, 17 Dec 2026).
 */
export default function ReturnsSettings() {
  // Hooks
  const copy = useCopy(returnSettingsContent)
  const settingsCopy = useCopy(settingsContent)
  const returnsCopy = useCopy(returnsContent)
  const rowsCopy = useCopy(settingsRowsContent)
  const switchCopy = useCopy(returnRequestSwitchesContent)
  const [form, setForm] = useState<ReturnPolicy | null>(null)
  const [saved, setSaved] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const { failed, retry } = useLoad(async () => {
    const p = await api.returns.policy()
    setForm(p)
    setSaved(JSON.stringify(p))
    return p
  })

  // Helpers
  const patch = (p: Partial<ReturnPolicy>) => setForm((f) => (f ? { ...f, ...p } : f))

  // Event handlers
  const handleReason = (code: ReturnReason, on: boolean) => {
    if (!form) return
    const next = on ? [...form.reasons, code] : form.reasons.filter((r) => r !== code)
    patch({ reasons: RETURN_REASONS.filter((r) => next.includes(r)) })
  }

  const handleSave = async () => {
    if (!form) return
    if (form.reasons.length === 0) {
      toast.error(copy.atLeastOne)
      return
    }
    setBusy(true)
    try {
      const next = await api.returns.savePolicy(form)
      setForm(next)
      setSaved(JSON.stringify(next))
      toast.success(copy.saved)
    } catch (err) {
      toast.error(errorText(err, copy.failed))
    } finally {
      setBusy(false)
    }
  }

  const handleDiscard = () => {
    if (saved) setForm(JSON.parse(saved) as ReturnPolicy)
  }

  // Render logic
  const dirty = form !== null && saved !== null && JSON.stringify(form) !== saved
  const r = rowsCopy.returns
  const rows = form
    ? [
        {
          id: 'requests',
          title: r.requests,
          value: form.enabled ? r.window(form.windowDays) : rowsCopy.off,
        },
        {
          id: 'reasons',
          title: r.reasons,
          value: r.reasonsValue(
            form.reasons.length + form.customReasons.length,
            RETURN_REASONS.length + form.customReasons.length,
          ),
        },
        {
          id: 'rules',
          title: r.autoApprove,
          value: form.autoApprove.enabled ? rowsCopy.on : rowsCopy.off,
        },
        {
          id: 'refund',
          title: r.refund,
          value: form.refundMethod === 'store_credit' ? r.storeCredit : r.original,
        },
      ]
    : []

  const value: Record<string, string> = Object.fromEntries(rows.map((row) => [row.id, row.value]))
  const home = form ? (
    <div className="flex flex-col gap-6">
      <SettingsSectionsHome
        sections={[
          {
            id: 'returns-rules',
            heading: r.rulesHeading,
            description: r.rulesHeadingHint,
            rows: [
              {
                id: 'requests',
                icon: <RotateCcw />,
                title: r.requests,
                hint: r.requestsHint,
                value: value.requests,
              },
              {
                id: 'reasons',
                icon: <ClipboardList />,
                title: r.reasons,
                hint: r.reasonsHint,
                value: value.reasons,
              },
              {
                id: 'rules',
                icon: <CheckIcon />,
                title: r.autoApprove,
                hint: r.autoApproveHint,
                value: value.rules,
              },
            ],
          },
        ]}
      />
      <AskRulesCard policy={form} onPatch={patch} />
      <RefundFeeCard policy={form} onPatch={patch} />
      <GoogleReturnsCard policy={form} onPatch={patch} />
      <SelfServiceCard policy={form} onPatch={patch} />
      <ExchangeSettingsCard policy={form} onPatch={patch} />
      <WarrantySettingsCard policy={form} onPatch={patch} />
      <SettingsSectionsHome
        sections={[
          {
            id: 'returns-refunds',
            heading: r.refundHeading,
            rows: [
              {
                id: 'refund',
                icon: <CreditCard />,
                title: r.refund,
                hint: r.refundHint,
                value: value.refund,
              },
            ],
          },
        ]}
      />
    </div>
  ) : null

  return (
    <div className="flex flex-col gap-4">
      <SaveBar
        open={dirty}
        message={settingsCopy.general.unsaved}
        saveLabel={copy.save}
        discardLabel={settingsCopy.general.discard}
        onSave={handleSave}
        onDiscard={handleDiscard}
        saving={busy}
      />
      {failed && !form ? (
        <LoadFailed failed={failed} onRetry={retry} />
      ) : !form ? (
        <SectionPageSkeleton rows={SETTINGS_SKELETON_ROWS.returns} />
      ) : (
        <SettingsDrill
          rows={rows}
          home={home}
          backLabel={r.back}
          header={{
            title: copy.title,
            subtitle: copy.subtitle,
          }}
        >
          <SettingsDrillPanel id="requests">
            <SettingsCard>
              <SwitchRow
                id="returns-enabled"
                label={copy.enabled}
                description={copy.enabledHint}
                checked={form.enabled}
                onChange={(enabled) => patch({ enabled })}
                weight="semibold"
                divided
              />
              {REQUEST_SWITCHES.map((key) => (
                <SwitchRow
                  key={key}
                  id={`returns-${key}`}
                  label={switchCopy[key]}
                  description={switchCopy[`${key}Hint`]}
                  checked={form[key]}
                  onChange={(on) => patch({ [key]: on })}
                  weight="semibold"
                  divided
                />
              ))}
              <SettingsRow
                label={copy.window}
                description={copy.windowHint}
                htmlFor="returns-window"
              >
                <div className="flex items-center gap-2">
                  <Input
                    size="lg"
                    id="returns-window"
                    type="number"
                    inputMode="numeric"
                    min="1"
                    max="90"
                    className="w-24"
                    value={form.windowDays}
                    onChange={(e) => patch({ windowDays: clampDays(e.target.value) })}
                  />
                  <span className="text-body text-muted-foreground">{copy.days}</span>
                </div>
              </SettingsRow>
              <SwitchRow
                id="returns-restock"
                label={copy.restock}
                description={copy.restockHint}
                checked={form.restockAutomatically}
                onChange={(restockAutomatically) => patch({ restockAutomatically })}
                weight="semibold"
                divided
              />
            </SettingsCard>
          </SettingsDrillPanel>

          <SettingsDrillPanel id="reasons">
            <SettingsCard title={copy.reasons} description={copy.reasonsHint}>
              {RETURN_REASONS.map((code) => (
                <SwitchRow
                  key={code}
                  id={`reason-${code}`}
                  label={returnsCopy.reasons[code]}
                  checked={form.reasons.includes(code)}
                  onChange={(on) => handleReason(code, on)}
                  className="py-3"
                  weight="semibold"
                  divided
                />
              ))}
            </SettingsCard>
            <ReturnCustomReasons
              reasons={form.customReasons}
              onChange={(customReasons) => patch({ customReasons })}
            />
          </SettingsDrillPanel>

          <SettingsDrillPanel id="rules">
            <ReturnsRulesCard policy={form} onPatch={patch} />
          </SettingsDrillPanel>

          <SettingsDrillPanel id="refund">
            <SettingsCard title={copy.refund}>
              <ChoiceList
                name="refund-method"
                value={form.refundMethod}
                onChange={(v) =>
                  patch({ refundMethod: v === 'store_credit' ? 'store_credit' : 'original' })
                }
                choices={[
                  { value: 'original', label: copy.refundOptions.original },
                  { value: 'store_credit', label: copy.refundOptions.store_credit },
                ]}
              />
            </SettingsCard>
          </SettingsDrillPanel>
        </SettingsDrill>
      )}
    </div>
  )
}
