'use client'

import type { CheckoutSettingsView, PaymentAdjustment, RolloutHold } from '@commerce/core'
import {
  RECOMMENDED_METHOD,
  type CheckoutSettings as Settings,
} from '@commerce/core/checkout-settings'
import { Button } from '@commerce/ui/shadcn/button'
import { Field, FieldLabel } from '@commerce/ui/shadcn/field'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@commerce/ui/shadcn/select'
import Link from 'next/link'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import SaveBar from '@/components/layout/save-bar'
import SectionPageSkeleton from '@/components/layout/section-page-skeleton'
import ChoiceList from '@/components/returns/choice-list'
import RolloutHoldChip from '@/components/rollouts/rollout-hold-chip'
import CartLimitCard from '@/components/settings/cart-limit-card'
import CheckoutBrandingSettings from '@/components/settings/checkout-branding-settings'
import CheckoutFieldsCard from '@/components/settings/checkout-fields-card'
import CheckoutHome from '@/components/settings/checkout-home'
import CheckoutTextCard, { editedCount } from '@/components/settings/checkout-text-card'
import RupeeInput from '@/components/settings/rupee-input'
import SettingsDrill from '@/components/settings/settings-drill'
import SettingsDrillPanel from '@/components/settings/settings-drill-panel'
import { SETTINGS_SKELETON_ROWS } from '@/components/settings/settings-skeleton-rows'
import LoadFailed from '@/components/states/load-failed'
import { checkoutRulesContent } from '@/data/checkout-rules'
import {
  checkoutBrandingContent,
  checkoutRecommendedContent,
  checkoutSettingsContent,
} from '@/data/checkout-settings'
import { PAYMENTS_PAGE_HREF } from '@/data/payments-setup'
import { settingsContent } from '@/data/settings'
import { useCopy } from '@/hooks/use-copy'
import { useLoad } from '@/hooks/use-load'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'
import SettingsCard from './settings-card'

type Form = { settings: Settings; codFee: PaymentAdjustment | null }

type Loaded = CheckoutSettingsView & { pincodeDirectory: boolean }

/* The select keeps `null` for "nothing chosen", so Automatic (stored as '') travels under this
   stand-in. */
const AUTOMATIC = '__automatic__'

/** A way to pay's name for the Recommended choice; a provider without copy shows its id. */
const methodName = (names: Record<string, string>, id: string) => names[id] ?? id

const formOf = (v: Loaded): Form => ({ settings: v.settings, codFee: v.codFee })

/**
 * Settings → Checkout, laid out like Shopify's Checkout settings (owner, 1 Dec 2026): titled
 * sections on the first screen (`CheckoutHome`), bigger details (branding, checkout content,
 * cart limit, minimum order, form fields) opening in place. One save covers everything.
 */
export default function CheckoutSettings() {
  // Hooks
  const copy = useCopy(checkoutSettingsContent)
  const settingsCopy = useCopy(settingsContent)
  const brandingCopy = useCopy(checkoutBrandingContent)
  const recCopy = useCopy(checkoutRecommendedContent)
  const rules = useCopy(checkoutRulesContent)
  const [loaded, setLoaded] = useState<Loaded | null>(null)
  const [form, setForm] = useState<Form | null>(null)
  const [saved, setSaved] = useState<string | null>(null)
  const [codKey, setCodKey] = useState(0)
  const [busy, setBusy] = useState(false)
  // The rollout that will replace the branding ("In rollout: Diwali sale"), when one does.
  const [hold, setHold] = useState<RolloutHold | null>(null)

  useEffect(() => {
    // Members without Rollouts: read just see no chip.
    api.rollouts
      .holds()
      .then((h) => setHold(h.checkout))
      .catch(() => undefined)
  }, [])
  const { failed, retry } = useLoad(async () => {
    const v = await api.checkoutSettings.get()
    setLoaded(v)
    setForm(formOf(v))
    setSaved(JSON.stringify(formOf(v)))
    return v
  })

  // Helpers
  const patch = (p: Partial<Settings>) =>
    setForm((f) => (f ? { ...f, settings: { ...f.settings, ...p } } : f))
  const patchBranding = (p: Partial<Settings['branding']>) =>
    setForm((f) =>
      f ? { ...f, settings: { ...f.settings, branding: { ...f.settings.branding, ...p } } } : f,
    )

  // Event handlers
  const handleSave = async () => {
    if (!form) return
    setBusy(true)
    try {
      const next = await api.checkoutSettings.save(form)
      setLoaded(next)
      setForm(formOf(next))
      setSaved(JSON.stringify(formOf(next)))
      toast.success(copy.saved)
    } catch (err) {
      toast.error(errorText(err, copy.failed))
    } finally {
      setBusy(false)
    }
  }

  const handleDiscard = () => {
    if (!saved) return
    setForm(JSON.parse(saved) as Form)
    setCodKey((k) => k + 1)
  }

  // Render logic
  const dirty = form !== null && saved !== null && JSON.stringify(form) !== saved
  const s = form?.settings
  const r = brandingCopy.rows
  // Recommended: automatic, the ways to pay that are on, a saved one since switched off, none.
  const savedOff =
    s &&
    loaded &&
    s.recommendedMethod !== RECOMMENDED_METHOD.automatic &&
    s.recommendedMethod !== RECOMMENDED_METHOD.none &&
    !loaded.paymentMethods.includes(s.recommendedMethod)
      ? s.recommendedMethod
      : null
  const recommendedOptions = [
    { value: RECOMMENDED_METHOD.automatic, label: recCopy.automatic },
    ...(loaded?.paymentMethods ?? []).map((id) => ({
      value: id,
      label: methodName(recCopy.methods, id),
    })),
    ...(savedOff
      ? [{ value: savedOff, label: recCopy.off(methodName(recCopy.methods, savedOff)) }]
      : []),
    { value: RECOMMENDED_METHOD.none, label: recCopy.none },
  ]
  const textEdits = s ? editedCount(s.content.en) + editedCount(s.content.hi) : 0
  // The details that open in place (`?open=`, old `#anchors`); the first screen is `CheckoutHome`.
  const rows = [
    { id: 'contact', title: r.contact },
    { id: 'minimum', title: r.minimum },
    { id: 'fields', title: rules.rows.fields },
    { id: 'cod', title: r.cod, help: copy.cod.moved },
    { id: 'cart-limit', title: rules.rows.cartLimit },
    { id: 'content', title: rules.rows.content },
    { id: 'branding', title: r.branding },
  ]
  const recommendedSelect = s ? (
    <Select
      value={s.recommendedMethod || AUTOMATIC}
      onValueChange={(v) => v !== null && patch({ recommendedMethod: v === AUTOMATIC ? '' : v })}
    >
      <SelectTrigger aria-label={recCopy.title}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {recommendedOptions.map((o) => (
          <SelectItem key={o.value} value={o.value || AUTOMATIC}>
            {o.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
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
      {failed && !loaded ? (
        <LoadFailed failed={failed} onRetry={retry} />
      ) : !form || !s || !loaded ? (
        <SectionPageSkeleton rows={SETTINGS_SKELETON_ROWS.checkout} />
      ) : (
        <SettingsDrill
          rows={rows}
          backLabel={r.back}
          header={{ title: copy.title }}
          home={
            <CheckoutHome
              settings={s}
              storeName={loaded.storeName}
              pincodeDirectory={loaded.pincodeDirectory}
              textEdits={textEdits}
              recommended={recommendedSelect}
              patch={patch}
            />
          }
        >
          <SettingsDrillPanel id="contact">
            <SettingsCard>
              <Field>
                <FieldLabel>{copy.contact.email}</FieldLabel>
                <ChoiceList
                  name="checkout-email"
                  value={s.email}
                  onChange={(v) => patch({ email: v === 'optional' ? 'optional' : 'required' })}
                  choices={[
                    { value: 'required', ...copy.contact.emailChoices.required },
                    { value: 'optional', ...copy.contact.emailChoices.optional },
                  ]}
                />
              </Field>
            </SettingsCard>
          </SettingsDrillPanel>

          <SettingsDrillPanel id="minimum">
            <SettingsCard>
              <RupeeInput
                key={`min-${codKey}`}
                id="checkout-minimum"
                label={copy.minimum.label}
                hint={copy.minimum.hint}
                paise={s.minimumOrderPaise}
                onChange={(minimumOrderPaise) => patch({ minimumOrderPaise })}
              />
            </SettingsCard>
          </SettingsDrillPanel>

          <SettingsDrillPanel id="cod">
            {/* Set with the other ways to pay now (#97); this row only points there. */}
            <SettingsCard>
              <Button
                variant="outline"
                className="self-start"
                nativeButton={false}
                render={<Link href={`${PAYMENTS_PAGE_HREF}&open=manual`} />}
              >
                {copy.cod.offLink}
              </Button>
            </SettingsCard>
          </SettingsDrillPanel>
          <SettingsDrillPanel id="fields">
            {/* "Company name and GSTIN" lives here only, beside the company field (#67). */}
            <CheckoutFieldsCard
              fields={s.fields}
              gstin={s.gstin}
              onChange={(fields) => patch({ fields })}
              onGstin={(gstin) => patch({ gstin })}
            />
          </SettingsDrillPanel>
          <SettingsDrillPanel id="cart-limit">
            <CartLimitCard limit={s.cartLimit} onChange={(cartLimit) => patch({ cartLimit })} />
          </SettingsDrillPanel>
          <SettingsDrillPanel id="content">
            <CheckoutTextCard text={s.content} onChange={(content) => patch({ content })} />
          </SettingsDrillPanel>
          <SettingsDrillPanel id="branding" className="flex flex-col gap-3">
            {hold ? (
              <div>
                <RolloutHoldChip hold={hold} />
              </div>
            ) : null}
            <CheckoutBrandingSettings
              branding={s.branding}
              orderNotes={s.orderNotes}
              storeName={loaded.storeName}
              onBranding={patchBranding}
              onOrderNotes={(orderNotes) => patch({ orderNotes })}
            />
          </SettingsDrillPanel>
        </SettingsDrill>
      )}
    </div>
  )
}
