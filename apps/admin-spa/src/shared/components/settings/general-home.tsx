'use client'

import type { StoreGeneral } from '@commerce/core/store-settings'
import {
  Braces,
  Building2,
  Database,
  Globe,
  History,
  MapPinLineIcon,
  Store,
} from '@commerce/ui/icons'
import type { ReactNode } from 'react'
import PaymentsSection from '@/components/payments/payments-section'
import { settingsContent } from '@/data/settings'
import { useCopy } from '@/hooks/use-copy'
import { routes } from '@/lib/routes'
import { useDrillNav } from './settings-drill'
import SettingsLinkRow from './settings-link-row'

type GeneralHomeProps = {
  form: StoreGeneral
  /** A row's line when its detail has a field to fix ("Needs a fix"), by drill id. */
  needsFix: Partial<Record<'store-details' | 'address' | 'formats', boolean>>
  addressMissing: boolean
  /** "INR · India (Asia/Kolkata)". */
  formatsValue: string
}

/** The square icon tile Shopify puts before a row. */
const tile = (icon: ReactNode) => (
  <span
    aria-hidden="true"
    className="flex size-8 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground [&_svg]:size-4"
  >
    {icon}
  </span>
)

/**
 * Settings → Store details' first screen in Shopify General's sections (owner, 1 Dec 2026):
 * Business details, Store contact details, Store defaults, Store assets, Resources, then the
 * store's data. The contact, address and formats rows open their details in place (`?open=`).
 */
export default function GeneralHome({
  form,
  needsFix,
  addressMissing,
  formatsValue,
}: GeneralHomeProps) {
  // Hooks
  const copy = useCopy(settingsContent).general
  const open = useDrillNav()

  // Render logic
  const h = copy.home
  const a = form.address
  const address = [a.line1, a.line2, [a.pincode, a.city, a.state].filter(Boolean).join(' ')]
    .filter(Boolean)
    .join(', ')
  const fix = (on: boolean | undefined, line: string) =>
    on ? <span className="text-destructive">{copy.rows.needsFix}</span> : line

  return (
    <div className="flex flex-col gap-6">
      <PaymentsSection id="general-business" heading={h.business}>
        <li>
          <SettingsLinkRow
            href={routes.settings.taxes()}
            leading={tile(<Building2 />)}
            title={h.businessRow}
            description={h.businessHint}
          />
        </li>
      </PaymentsSection>

      <PaymentsSection id="general-contact" heading={h.contact}>
        <li>
          <SettingsLinkRow
            onClick={() => open('store-details')}
            leading={tile(<Store />)}
            title={form.name || copy.details.heading}
            description={fix(
              needsFix['store-details'],
              `${form.contactEmail || h.noEmail} · ${form.contactPhone || h.noPhone}`,
            )}
          />
        </li>
        <li>
          <SettingsLinkRow
            onClick={() => open('address')}
            leading={tile(<MapPinLineIcon />)}
            title={copy.address.heading}
            description={fix(
              needsFix.address,
              addressMissing || !address ? copy.rows.notAdded : address,
            )}
          />
        </li>
      </PaymentsSection>

      <PaymentsSection id="general-defaults" heading={h.defaults}>
        <li>
          <SettingsLinkRow
            onClick={() => open('formats')}
            leading={tile(<Globe />)}
            title={copy.locale.heading}
            description={fix(needsFix.formats, formatsValue)}
          />
        </li>
      </PaymentsSection>

      <PaymentsSection id="general-assets" heading={h.assets}>
        <li>
          <SettingsLinkRow
            href={routes.settings.customData()}
            leading={tile(<Braces />)}
            title={h.customData}
            description={h.customDataHint}
          />
        </li>
      </PaymentsSection>

      <PaymentsSection id="general-resources" heading={h.resources}>
        <li>
          <SettingsLinkRow
            href={routes.settings.activityLog()}
            leading={tile(<History />)}
            title={h.activity}
            description={h.activityHint}
          />
        </li>
      </PaymentsSection>

      <PaymentsSection id="general-data" heading={copy.rows.data}>
        <li>
          <SettingsLinkRow
            onClick={() => open('data')}
            leading={tile(<Database />)}
            title={copy.rows.dataValue}
            description={h.dataHint}
          />
        </li>
      </PaymentsSection>
    </div>
  )
}
