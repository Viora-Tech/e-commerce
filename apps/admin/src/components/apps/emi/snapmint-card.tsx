'use client'

import type { EmiProviderStatus, SnapmintEmiSettings } from '@commerce/plugin-emi/offer'
import { ExternalLink } from '@commerce/ui/icons'
import { Switch } from '@commerce/ui/shadcn/switch'
import Link from 'next/link'
import DataCard from '@/components/layout/data-card'
import SettingsRow from '@/components/settings/settings-row'
import { emiContent } from '@/data/emi'
import { useCopy } from '@/hooks/use-copy'
import { routes } from '@/lib/routes'
import ProviderCardHead from './provider-card-head'
import RupeeInput from './rupee-input'

type SnapmintCardProps = {
  status: EmiProviderStatus
  on: boolean
  onToggle: (on: boolean) => void
  settings: SnapmintEmiSettings
  onChange: (next: SnapmintEmiSettings) => void
}

/**
 * Snapmint's card (Figma frame 3): show it or not, where shoppers find it (the Cardless EMI ·
 * Pay later tab, its only place), its lowest order amount, whether plans show the part paid now,
 * and a link to the Snapmint app where its plans come from.
 */
export default function SnapmintCard({
  status,
  on,
  onToggle,
  settings,
  onChange,
}: SnapmintCardProps) {
  // Hooks
  const copy = useCopy(emiContent)

  // Render logic
  const s = copy.snapmint

  return (
    <DataCard bodyClassName="flex flex-col gap-5">
      <ProviderCardHead
        logo="/emi-logos/snapmint-mark.png"
        name={s.name}
        help={s.help}
        status={status}
        action={
          <Switch
            aria-label={copy.provider.showLabel(s.name)}
            checked={on}
            disabled={!on && status === 'not-connected'}
            onCheckedChange={onToggle}
          />
        }
      />
      <div className="flex flex-col border-t border-hairline pt-5">
        <SettingsRow label={s.showUnder} description={s.showUnderHelp}>
          <span className="text-body text-ink-strong">{s.showUnderValue}</span>
        </SettingsRow>
        <SettingsRow label={s.minLabel} description={s.minHelp} htmlFor="emi-snap-min">
          <RupeeInput
            id="emi-snap-min"
            valuePaise={settings.minOrderPaise}
            onChange={(paise) => onChange({ ...settings, minOrderPaise: paise })}
          />
        </SettingsRow>
        <SettingsRow label={s.downLabel} description={s.downHelp} htmlFor="emi-snap-down">
          <Switch
            id="emi-snap-down"
            checked={settings.showDownPayment}
            onCheckedChange={(v) => onChange({ ...settings, showDownPayment: v })}
          />
        </SettingsRow>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-muted px-3 py-2">
        <span className="text-caption text-muted-foreground">{s.plansNote}</span>
        <Link
          href={routes.apps.page('snapmint')}
          className="inline-flex items-center gap-1 text-caption font-medium text-primary underline"
        >
          {s.open}
          <ExternalLink className="size-3.5" />
        </Link>
      </div>
    </DataCard>
  )
}
