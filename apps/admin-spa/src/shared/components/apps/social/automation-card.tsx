'use client'

import { Switch } from '@commerce/ui/shadcn/switch'
import { useState } from 'react'
import { toast } from 'sonner'
import DataCard from '@/components/layout/data-card'
import SaveBar from '@/components/layout/save-bar'
import SettingsCard from '@/components/settings/settings-card'
import SettingsRow from '@/components/settings/settings-row'
import { socialSetupContent } from '@/data/social-setup'
import { useCopy } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'
import { type AutomationKind, automationForm, automationInput } from './automation-form'
import AutomationScheduleFields from './automation-schedule-fields'
import CaptionStyleFields from './caption-style-fields'
import NetworkChecks from './network-checks'
import type { SocialAccount, SocialAutomation } from './social-types'

type AutomationCardProps = {
  kind: AutomationKind
  saved: SocialAutomation | undefined
  accounts: SocialAccount[]
  collections: { id: string; title: string }[]
  onSaved: (row: SocialAutomation) => void
}

/**
 * One automation's tab: its on/off card on top, then its settings (networks, timing, approval)
 * and its caption style in cards below; changes save from the sticky Save bar.
 */
export default function AutomationCard({
  kind,
  saved,
  accounts,
  collections,
  onSaved,
}: AutomationCardProps) {
  // Hooks
  const setup = useCopy(socialSetupContent)
  const [form, setForm] = useState(() => automationForm(kind, saved))
  const [busy, setBusy] = useState(false)

  // Event handlers
  const handleChange = (patch: Partial<typeof form>) => setForm((f) => ({ ...f, ...patch }))
  const handleSave = async () => {
    setBusy(true)
    try {
      const row = await api.social.saveAutomation({
        id: saved?.id ?? null,
        automation: automationInput(form),
      })
      onSaved(row)
      toast.success(setup.saved)
    } catch (err) {
      toast.error(errorText(err, setup.failed))
    } finally {
      setBusy(false)
    }
  }

  // Render logic
  const a = setup.automations
  const head = kind === 'new_product' ? a.newProduct : a.routine
  const id = `social-${kind}`
  const dirty = JSON.stringify(form) !== JSON.stringify(automationForm(kind, saved))

  return (
    <>
      <SaveBar
        open={dirty}
        message={setup.unsaved}
        saveLabel={setup.save}
        discardLabel={setup.discard}
        onSave={handleSave}
        onDiscard={() => setForm(automationForm(kind, saved))}
        saving={busy}
      />
      <DataCard
        title={head.title}
        subtitle={head.help}
        className="h-auto"
        action={
          <div className="flex items-center gap-2">
            <span className="text-caption text-muted-foreground">
              {form.enabled ? a.on : a.off}
            </span>
            <Switch
              aria-label={head.title}
              checked={form.enabled}
              onCheckedChange={(enabled) => handleChange({ enabled })}
            />
          </div>
        }
      >
        <p className="text-caption text-muted-foreground">{a.soldOut}</p>
      </DataCard>
      <SettingsCard>
        <SettingsRow label={a.networks} description={a.networksHelp}>
          <NetworkChecks
            idPrefix={id}
            value={form.networks}
            accounts={accounts}
            onChange={(networks) => handleChange({ networks })}
          />
        </SettingsRow>
        <AutomationScheduleFields form={form} collections={collections} onChange={handleChange} />
        <SettingsRow
          label={a.approveFirst}
          description={a.approveFirstHelp}
          htmlFor={`${id}-approve`}
        >
          <Switch
            id={`${id}-approve`}
            checked={form.approveFirst}
            onCheckedChange={(approveFirst) => handleChange({ approveFirst })}
          />
        </SettingsRow>
      </SettingsCard>
      <SettingsCard title={a.caption}>
        <CaptionStyleFields
          idPrefix={id}
          value={form.captionStyle}
          onChange={(captionStyle) => handleChange({ captionStyle })}
        />
      </SettingsCard>
    </>
  )
}
