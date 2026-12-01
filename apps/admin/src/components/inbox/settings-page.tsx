'use client'

import { INBOX_CONTACT_CAPTURE, type InboxSettings } from '@commerce/core/inbox'
import { permissions } from '@commerce/core/permissions'
import { Input } from '@commerce/ui/shadcn/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@commerce/ui/shadcn/select'
import { Switch } from '@commerce/ui/shadcn/switch'
import { Textarea } from '@commerce/ui/shadcn/textarea'
import { useState } from 'react'
import { toast } from 'sonner'
import PageHeader from '@/components/layout/page-header'
import PillTabs from '@/components/layout/pill-tabs'
import SaveBar from '@/components/layout/save-bar'
import SettingsCard from '@/components/settings/settings-card'
import SettingsRow from '@/components/settings/settings-row'
import { inboxContent } from '@/data/inbox'
import { useCopy } from '@/hooks/use-copy'
import { usePermissions } from '@/hooks/use-permissions'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'
import AiAgentSettings from './ai-agent-settings'
import BlockedSenders from './blocked-senders'
import HoursEditor from './hours-editor'

type SettingsPageProps = {
  settings: InboxSettings
  timeZone: string
}

const AVAILABILITY = ['always', 'hours', 'offline'] as const

/** A whole number from a field, kept inside `min`..`max`; the old value when it does not parse. */
function wholeNumber(raw: string, min: number, max: number, fallback: number): number {
  const n = Number.parseInt(raw, 10)
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback
}

/** The page's tabs, in order (owner 18 Nov 2026: tabs, not one long page). */
const SECTIONS = ['chat', 'hours', 'ai', 'contact', 'privacy', 'blocked'] as const
type Section = (typeof SECTIONS)[number]

/**
 * Sales channels › Inbox › Settings: the chat button and greeting, business hours and the away
 * message, the AI agent, what is asked of guests, the unanswered email, retention, and blocked senders.
 */
export default function SettingsPage({ settings, timeZone }: SettingsPageProps) {
  // Hooks
  const copy = useCopy(inboxContent)
  const { hasPermission } = usePermissions()
  const [saved, setSaved] = useState(settings)
  const [form, setForm] = useState(settings)
  const [saving, setSaving] = useState(false)
  const [tab, setTab] = useState<Section>('chat')

  // Helpers
  const patch = (next: Partial<InboxSettings>) => setForm((f) => ({ ...f, ...next }))

  // Event handlers
  const handleSave = async () => {
    setSaving(true)
    try {
      const next = await api.inbox.settings.save(form)
      setSaved(next)
      setForm(next)
      toast.success(copy.settings.saved)
    } catch (err) {
      toast.error(errorText(err, copy.failed))
    } finally {
      setSaving(false)
    }
  }

  // Render logic
  const s = copy.settings
  const canManage = hasPermission(permissions.INBOX_MANAGE)
  const dirty = JSON.stringify(form) !== JSON.stringify(saved)

  return (
    <>
      <SaveBar
        open={dirty && canManage}
        message={s.unsaved}
        saveLabel={s.save}
        discardLabel={s.discard}
        onSave={handleSave}
        onDiscard={() => setForm(saved)}
        saving={saving}
      />
      <PageHeader title={s.title} summary={s.subtitle} />
      <PillTabs
        variant="underline"
        label={s.jump.label}
        value={tab}
        onChange={setTab}
        tabs={SECTIONS.map((id) => ({ value: id, label: s.jump[id] }))}
      />
      <fieldset disabled={!canManage} className="flex min-w-0 flex-col gap-6">
        <div hidden={tab !== 'chat'} className="flex flex-col gap-6">
          <SettingsCard title={s.chat.title}>
            <SettingsRow
              label={s.chat.greeting.label}
              description={s.chat.greeting.help}
              htmlFor="inbox-greeting"
            >
              <Textarea
                id="inbox-greeting"
                rows={2}
                maxLength={300}
                placeholder={s.chat.greeting.placeholder}
                value={form.greeting}
                onChange={(e) => patch({ greeting: e.target.value })}
              />
            </SettingsRow>
            <SettingsRow
              label={s.chat.sound.label}
              description={s.chat.sound.help}
              htmlFor="inbox-sound"
            >
              <Switch
                id="inbox-sound"
                checked={form.sound}
                onCheckedChange={(sound) => patch({ sound })}
              />
            </SettingsRow>
          </SettingsCard>
        </div>
        <div hidden={tab !== 'hours'} className="flex flex-col gap-6">
          <SettingsCard title={s.availability.title} description={s.availability.help(timeZone)}>
            <SettingsRow label={s.availability.label} htmlFor="inbox-availability">
              <Select
                value={form.availability}
                onValueChange={(v) =>
                  v !== null &&
                  patch({
                    availability: AVAILABILITY.find((a) => a === v) ?? 'always',
                  })
                }
              >
                <SelectTrigger id="inbox-availability">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {AVAILABILITY.map((a) => (
                    <SelectItem key={a} value={a}>
                      {s.availability.options[a]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </SettingsRow>
            {form.availability === 'hours' ? (
              <SettingsRow label={s.availability.hours}>
                <HoursEditor hours={form.hours} onChange={(hours) => patch({ hours })} />
              </SettingsRow>
            ) : null}
            <SettingsRow
              label={s.availability.away.label}
              description={s.availability.away.help}
              htmlFor="inbox-away"
            >
              <Textarea
                id="inbox-away"
                rows={2}
                maxLength={300}
                placeholder={s.availability.away.placeholder}
                value={form.awayMessage}
                onChange={(e) => patch({ awayMessage: e.target.value })}
              />
            </SettingsRow>
          </SettingsCard>
        </div>
        <div hidden={tab !== 'ai'} className="flex flex-col gap-6">
          <AiAgentSettings value={form.ai} onChange={(ai) => patch({ ai })} />
        </div>
        <div hidden={tab !== 'contact'} className="flex flex-col gap-6">
          <SettingsCard title={s.contact.title}>
            <SettingsRow
              label={s.contact.capture.label}
              description={s.contact.capture.help}
              htmlFor="inbox-capture"
            >
              <Select
                value={form.contactCapture}
                onValueChange={(v) =>
                  v !== null &&
                  patch({
                    contactCapture: INBOX_CONTACT_CAPTURE.find((c) => c === v) ?? 'optional',
                  })
                }
              >
                <SelectTrigger id="inbox-capture">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {INBOX_CONTACT_CAPTURE.map((c) => (
                    <SelectItem key={c} value={c}>
                      {s.contact.capture.options[c]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </SettingsRow>
            <SettingsRow
              label={s.contact.signIn.label}
              description={s.contact.signIn.help}
              htmlFor="inbox-sign-in"
            >
              <Switch
                id="inbox-sign-in"
                checked={form.requireSignIn}
                onCheckedChange={(requireSignIn) => patch({ requireSignIn })}
              />
            </SettingsRow>
          </SettingsCard>

          <SettingsCard title={s.email.title}>
            <SettingsRow
              label={s.email.fallback.label}
              description={s.email.fallback.help}
              htmlFor="inbox-fallback"
            >
              <div className="flex items-center gap-2">
                <Input
                  id="inbox-fallback"
                  inputMode="numeric"
                  className="w-24"
                  value={String(form.emailFallbackMinutes)}
                  onChange={(e) =>
                    patch({
                      emailFallbackMinutes: wholeNumber(
                        e.target.value,
                        0,
                        240,
                        form.emailFallbackMinutes,
                      ),
                    })
                  }
                />
                <span className="text-body text-muted-foreground">{s.email.fallback.suffix}</span>
              </div>
            </SettingsRow>
          </SettingsCard>
        </div>
        <div hidden={tab !== 'privacy'} className="flex flex-col gap-6">
          <SettingsCard title={s.privacy.title}>
            <SettingsRow
              label={s.privacy.retention.label}
              description={s.privacy.retention.help}
              htmlFor="inbox-retention"
            >
              <div className="flex items-center gap-2">
                <Input
                  id="inbox-retention"
                  inputMode="numeric"
                  className="w-24"
                  value={String(form.retentionMonths)}
                  onChange={(e) =>
                    patch({
                      retentionMonths: wholeNumber(e.target.value, 3, 60, form.retentionMonths),
                    })
                  }
                />
                <span className="text-body text-muted-foreground">
                  {s.privacy.retention.suffix}
                </span>
              </div>
            </SettingsRow>
          </SettingsCard>
        </div>
      </fieldset>
      {tab === 'blocked' ? <BlockedSenders /> : null}
    </>
  )
}
