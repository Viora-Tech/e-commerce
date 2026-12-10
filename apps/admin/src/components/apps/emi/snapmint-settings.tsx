'use client'

import type { SnapmintEmiSettings } from '@commerce/plugin-emi/offer'
import { ExternalLink } from '@commerce/ui/icons'
import { Switch } from '@commerce/ui/shadcn/switch'
import Link from '@/components/layout/link'
import SettingsRow from '@/components/settings/settings-row'
import { emiContent } from '@/data/emi'
import { useCopy } from '@/hooks/use-copy'
import { routes } from '@/lib/routes'
import RupeeInput from './rupee-input'

type SnapmintSettingsProps = {
  settings: SnapmintEmiSettings
  onChange: (next: SnapmintEmiSettings) => void
}

/**
 * Snapmint's settings, opened from its row in the Payment gateways card: where shoppers find it
 * (the EMI on UPI section, its only place), its lowest order amount, whether plans show the part paid now,
 * and a link to the Snapmint app where its plans come from.
 */
export default function SnapmintSettings({ settings, onChange }: SnapmintSettingsProps) {
  // Hooks
  const copy = useCopy(emiContent)

  // Render logic
  const s = copy.snapmint

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col">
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
    </div>
  )
}
