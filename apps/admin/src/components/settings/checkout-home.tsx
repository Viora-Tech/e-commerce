'use client'

import type { CheckoutSettings } from '@commerce/core/checkout-settings'
import { Archive, MapPinLineIcon, Palette, ShoppingCart } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import { Field, FieldLabel } from '@commerce/ui/shadcn/field'
import { Switch } from '@commerce/ui/shadcn/switch'
import type { ReactNode } from 'react'
import Link from '@/components/layout/link'
import StatusChip from '@/components/layout/status-chip'
import PaymentsSection from '@/components/payments/payments-section'
import ChoiceList from '@/components/returns/choice-list'
import { checkoutRulesContent } from '@/data/checkout-rules'
import {
  checkoutBrandingContent,
  checkoutPageContent,
  checkoutRecommendedContent,
  checkoutSettingsContent,
} from '@/data/checkout-settings'
import { PAYMENTS_PAGE_HREF } from '@/data/payments-setup'
import { useCopy, useFormat } from '@/hooks/use-copy'
import { routes } from '@/lib/routes'
import CheckoutInfoRows from './checkout-info-rows'
import CheckoutPhoneCodeRow from './checkout-phone-code-row'
import { useDrillNav } from './settings-drill'
import SettingsLinkRow from './settings-link-row'

type CheckoutHomeProps = {
  settings: CheckoutSettings
  storeName: string
  /** PIN code lookup data is installed, so PIN code first can fill city and state. */
  pincodeDirectory: boolean
  /** Checkout text lines changed from the defaults, both languages. */
  textEdits: number
  /** The Recommended way to pay select, built by the page from the ways to pay that are on. */
  recommended: ReactNode
  patch: (p: Partial<CheckoutSettings>) => void
}

/** The square icon tile Shopify puts before a configuration row. */
const tile = (icon: ReactNode) => (
  <span
    aria-hidden="true"
    className="flex size-8 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground [&_svg]:size-4"
  >
    {icon}
  </span>
)

/**
 * Settings → Checkout's first screen, section by section as Shopify's Checkout settings page
 * (owner, 1 Dec 2026): style, customer contact method, customer information, order processing,
 * abandoned checkouts, checkout language, advanced preferences, then checkout rules with our
 * Indian extras (minimum order, cash on delivery, Recommended way to pay). Every edit goes
 * through `patch` into the page's one save bar; bigger details open in place (`?open=`).
 */
export default function CheckoutHome({
  settings: s,
  storeName,
  pincodeDirectory,
  textEdits,
  recommended,
  patch,
}: CheckoutHomeProps) {
  // Hooks
  const copy = useCopy(checkoutPageContent)
  const page = useCopy(checkoutSettingsContent)
  const { rows: r } = useCopy(checkoutBrandingContent)
  const rules = useCopy(checkoutRulesContent)
  const recCopy = useCopy(checkoutRecommendedContent)
  const fmt = useFormat()
  const open = useDrillNav()

  // Render logic
  const limitOn = s.cartLimit.maxPerProduct > 0 || s.cartLimit.overrides.length > 0
  const limitValue =
    s.cartLimit.maxPerProduct > 0
      ? rules.rows.limitValue(s.cartLimit.maxPerProduct)
      : s.cartLimit.overrides.length > 0
        ? rules.rows.overrides(s.cartLimit.overrides.length)
        : null

  return (
    <div className="flex flex-col gap-6">
      <PaymentsSection
        id="checkout-style"
        heading={copy.style.heading}
        description={copy.style.description}
      >
        <li className="flex flex-wrap items-center gap-3 px-5 py-4">
          {tile(<Palette />)}
          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="flex flex-wrap items-center gap-2 text-body font-medium text-ink-strong">
              {copy.style.name(storeName)}
              <StatusChip tone="success">{copy.style.active}</StatusChip>
            </span>
            <span className="text-caption text-muted-foreground">{copy.style.value}</span>
          </span>
          {/* Shopify's Customize: the full-screen checkout editor over the real checkout. */}
          <Button
            variant="outline"
            size="sm"
            nativeButton={false}
            render={<Link href={routes.settings.checkoutEditor()} />}
          >
            {copy.style.edit}
          </Button>
        </li>
      </PaymentsSection>

      <PaymentsSection
        id="checkout-contact"
        heading={copy.contact.heading}
        description={copy.contact.description}
        empty={
          <div className="flex flex-col gap-4 p-5">
            <div className="flex flex-col gap-0.5">
              <span className="text-body font-medium text-ink-strong">{copy.contact.mobile}</span>
              <span className="text-caption text-muted-foreground">{copy.contact.mobileHint}</span>
            </div>
            <Field>
              <FieldLabel>{page.contact.email}</FieldLabel>
              <ChoiceList
                name="checkout-email"
                value={s.email}
                onChange={(v) => patch({ email: v === 'optional' ? 'optional' : 'required' })}
                choices={[
                  { value: 'required', ...page.contact.emailChoices.required },
                  { value: 'optional', ...page.contact.emailChoices.optional },
                ]}
              />
            </Field>
            <CheckoutPhoneCodeRow on={s.phoneCode} onChange={(phoneCode) => patch({ phoneCode })} />
          </div>
        }
      />

      <PaymentsSection id="checkout-info" heading={copy.info.heading}>
        <CheckoutInfoRows
          fields={s.fields}
          gstin={s.gstin}
          onChange={(fields) => patch({ fields })}
          onGstin={(gstin) => patch({ gstin })}
        />
      </PaymentsSection>

      <PaymentsSection
        id="checkout-processing"
        heading={copy.processing.heading}
        description={copy.processing.description}
      >
        <li className="flex items-center gap-3 px-5 py-4">
          {tile(<Archive />)}
          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
            <label htmlFor="checkout-archive" className="text-body font-medium text-ink-strong">
              {r.archiveCancelled}
            </label>
            <span className="text-caption text-muted-foreground">{r.archiveCancelledHint}</span>
          </span>
          <Switch
            id="checkout-archive"
            checked={s.archiveCancelled}
            onCheckedChange={(archiveCancelled) => patch({ archiveCancelled })}
          />
        </li>
      </PaymentsSection>

      <PaymentsSection
        id="checkout-abandoned"
        heading={copy.abandoned.heading}
        description={copy.abandoned.description}
        action={
          <Button
            variant="outline"
            size="sm"
            nativeButton={false}
            render={<Link href={routes.orders.abandonedCheckouts()} />}
          >
            {copy.abandoned.action}
          </Button>
        }
        empty={<p className="p-5 text-body text-muted-foreground">{copy.abandoned.body}</p>}
      />

      <PaymentsSection id="checkout-language" heading={copy.language.heading}>
        <li className="flex flex-wrap items-center gap-3 px-5 py-4">
          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="text-body text-ink-strong">{copy.language.languages}</span>
            <span className="text-caption text-muted-foreground">
              {textEdits > 0 ? rules.rows.contentEdited(textEdits) : rules.rows.contentDefault}
            </span>
          </span>
          <Button variant="outline" size="sm" onClick={() => open('content')}>
            {copy.language.edit}
          </Button>
        </li>
      </PaymentsSection>

      <PaymentsSection id="checkout-advanced" heading={copy.advanced.heading}>
        <li className="flex items-center gap-3 px-5 py-4">
          {tile(<MapPinLineIcon />)}
          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
            <label htmlFor="checkout-pincode" className="text-body font-medium text-ink-strong">
              {copy.advanced.address}
            </label>
            <span className="text-caption text-muted-foreground">
              {page.address.pincodeFirst}.{' '}
              {s.pincodeFirst && !pincodeDirectory
                ? page.address.directoryMissing
                : page.address.pincodeFirstHint}
            </span>
          </span>
          <Switch
            id="checkout-pincode"
            checked={s.pincodeFirst}
            onCheckedChange={(pincodeFirst) => patch({ pincodeFirst })}
          />
        </li>
        <li>
          <SettingsLinkRow
            onClick={() => open('cart-limit')}
            leading={tile(<ShoppingCart />)}
            title={copy.advanced.cartLimit}
            description={limitValue ?? copy.advanced.cartLimitHint}
            value={
              <StatusChip tone={limitOn ? 'success' : 'neutral'}>
                {limitOn ? copy.advanced.on : copy.advanced.off}
              </StatusChip>
            }
          />
        </li>
      </PaymentsSection>

      <PaymentsSection
        id="checkout-rules"
        heading={copy.rules.heading}
        description={copy.rules.description}
      >
        <li>
          <SettingsLinkRow
            onClick={() => open('minimum')}
            title={r.minimum}
            description={copy.rules.minimumHint}
            value={s.minimumOrderPaise > 0 ? fmt.money(s.minimumOrderPaise) : r.noMinimum}
          />
        </li>
        <li>
          <SettingsLinkRow
            href={`${PAYMENTS_PAGE_HREF}&open=manual`}
            title={page.cod.heading}
            description={copy.rules.codHint}
          />
        </li>
        <li className="flex flex-wrap items-center gap-3 px-5 py-4">
          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="text-body font-medium text-ink-strong">{recCopy.title}</span>
            <span className="text-caption text-muted-foreground">{recCopy.hint}</span>
          </span>
          {recommended}
        </li>
      </PaymentsSection>
    </div>
  )
}
