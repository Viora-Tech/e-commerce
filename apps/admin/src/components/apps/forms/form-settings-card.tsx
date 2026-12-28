'use client'

import {
  type CustomFormSettings,
  FORM_STATUSES,
  type FormStatus,
} from '@commerce/plugin-forms/types'
import { Input } from '@commerce/ui/shadcn/input'
import ChoiceSelect from '@/components/apps/shared/choice-select'
import SettingsCard from '@/components/settings/settings-card'
import SettingsRow from '@/components/settings/settings-row'
import { formsContent } from '@/data/forms'
import { useCopy } from '@/hooks/use-copy'

type FormSettingsCardProps = {
  status: FormStatus
  settings: CustomFormSettings
  onStatus: (status: FormStatus) => void
  onChange: (settings: CustomFormSettings) => void
}

/** Form › Settings: live or not, the button and thank-you words, and where answers are emailed. */
export default function FormSettingsCard({
  status,
  settings,
  onStatus,
  onChange,
}: FormSettingsCardProps) {
  // Hooks
  const copy = useCopy(formsContent.builder.settings)
  const statuses = useCopy(formsContent.statuses)

  // Render logic
  return (
    <SettingsCard title={copy.title}>
      <SettingsRow label={copy.status} description={copy.statusHelp} htmlFor="form-status">
        <ChoiceSelect
          id="form-status"
          value={status}
          options={FORM_STATUSES.map((s) => ({ value: s, label: statuses[s] }))}
          onChange={onStatus}
          className="w-full"
        />
      </SettingsRow>
      <SettingsRow label={copy.submitLabel} htmlFor="form-submit-label">
        <Input
          id="form-submit-label"
          maxLength={40}
          value={settings.submitLabel}
          onChange={(e) => onChange({ ...settings, submitLabel: e.target.value })}
        />
      </SettingsRow>
      <SettingsRow label={copy.successMessage} htmlFor="form-success">
        <Input
          id="form-success"
          maxLength={500}
          value={settings.successMessage}
          onChange={(e) => onChange({ ...settings, successMessage: e.target.value })}
        />
      </SettingsRow>
      <SettingsRow
        label={copy.notifyEmail}
        description={copy.notifyEmailHelp}
        htmlFor="form-notify"
      >
        <Input
          id="form-notify"
          type="email"
          maxLength={254}
          value={settings.notifyEmail}
          onChange={(e) => onChange({ ...settings, notifyEmail: e.target.value })}
        />
      </SettingsRow>
    </SettingsCard>
  )
}
