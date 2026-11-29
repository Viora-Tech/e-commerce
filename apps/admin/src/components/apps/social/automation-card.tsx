'use client'

import { Button } from '@commerce/ui/shadcn/button'
import { Switch } from '@commerce/ui/shadcn/switch'
import { useState } from 'react'
import { toast } from 'sonner'
import DataCard from '@/components/layout/data-card'
import SectionHead from '@/components/layout/section-head'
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

/** One automation in its own card: on/off, networks, timing, approval and caption style. */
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
    <DataCard
      title={head.title}
      subtitle={head.help}
      action={
        <div className="flex items-center gap-2">
          <span className="text-caption text-muted-foreground">{form.enabled ? a.on : a.off}</span>
          <Switch
            aria-label={head.title}
            checked={form.enabled}
            onCheckedChange={(enabled) => handleChange({ enabled })}
          />
        </div>
      }
      footer={
        <Button onClick={handleSave} disabled={busy || !dirty}>
          {setup.save}
        </Button>
      }
    >
      <div className="flex flex-col gap-1">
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
      </div>
      <div className="mt-4 flex flex-col gap-1 border-t border-border pt-4">
        <SectionHead title={a.caption} />
        <CaptionStyleFields
          idPrefix={id}
          value={form.captionStyle}
          onChange={(captionStyle) => handleChange({ captionStyle })}
        />
      </div>
      <p className="mt-3 text-caption text-muted-foreground">{a.soldOut}</p>
    </DataCard>
  )
}
