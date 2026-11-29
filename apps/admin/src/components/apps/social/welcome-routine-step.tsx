'use client'

import { Button } from '@commerce/ui/shadcn/button'
import { NativeSelect, NativeSelectOption } from '@commerce/ui/shadcn/native-select'
import { Switch } from '@commerce/ui/shadcn/switch'
import { useRouter } from 'next/navigation'
import { useState } from 'react'
import { toast } from 'sonner'
import SettingsRow from '@/components/settings/settings-row'
import { socialComposeContent } from '@/data/social-compose'
import { socialSetupContent } from '@/data/social-setup'
import { useCopy } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'
import { routes } from '@/lib/routes'
import { automationForm, automationInput, HOURS } from './automation-form'
import DayPicker from './day-picker'
import type { SocialAccount } from './social-types'

type WelcomeRoutineStepProps = {
  accounts: SocialAccount[]
  onBack: () => void
}

/** Step 3, "Keep it going": days, posts a day, hours and approval, then Turn on regular posting. */
export default function WelcomeRoutineStep({ accounts, onBack }: WelcomeRoutineStepProps) {
  // Hooks
  const { welcome } = useCopy(socialComposeContent)
  const setup = useCopy(socialSetupContent)
  const router = useRouter()
  const [form, setForm] = useState(() => automationForm('routine', undefined))
  const [busy, setBusy] = useState(false)

  // Event handlers
  const handleTurnOn = async () => {
    setBusy(true)
    try {
      const existing = (await api.social.automations()).find((a) => a.kind === 'routine')
      await api.social.saveAutomation({
        id: existing?.id ?? null,
        automation: automationInput({ ...form, enabled: true }),
      })
      toast.success(w.done)
      router.push(home)
    } catch (err) {
      toast.error(errorText(err, setup.failed))
    } finally {
      setBusy(false)
    }
  }

  // Render logic
  const w = welcome.routine
  const home = routes.apps.page('social')
  const connected = accounts.some((a) => a.status === 'connected')

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col gap-2 text-center">
        <span className="text-caption text-muted-foreground">{w.eyebrow}</span>
        <h1 className="text-page-title text-ink-strong">{w.title}</h1>
        <p className="text-body text-muted-foreground">{w.body}</p>
      </div>
      <div className="flex flex-col gap-1">
        <SettingsRow label={w.days}>
          <DayPicker
            label={w.days}
            value={form.days}
            onChange={(days) => setForm((f) => ({ ...f, days }))}
          />
        </SettingsRow>
        <SettingsRow label={w.perDay} htmlFor="welcome-per-day">
          <NativeSelect
            id="welcome-per-day"
            value={String(form.postsPerDay)}
            onChange={(e) => setForm((f) => ({ ...f, postsPerDay: Number(e.target.value) }))}
          >
            {[1, 2, 3].map((n) => (
              <NativeSelectOption key={n} value={String(n)}>
                {n}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </SettingsRow>
        <SettingsRow label={w.window}>
          <div className="flex items-center gap-2">
            <NativeSelect
              aria-label={w.window}
              value={form.windowFrom}
              onChange={(e) => setForm((f) => ({ ...f, windowFrom: e.target.value }))}
            >
              {HOURS.map((h) => (
                <NativeSelectOption key={h} value={h}>
                  {h}
                </NativeSelectOption>
              ))}
            </NativeSelect>
            <span className="text-body text-muted-foreground">{w.and}</span>
            <NativeSelect
              aria-label={w.window}
              value={form.windowTo}
              onChange={(e) => setForm((f) => ({ ...f, windowTo: e.target.value }))}
            >
              {[...HOURS.slice(1), '23:59'].map((h) => (
                <NativeSelectOption key={h} value={h}>
                  {h}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </div>
        </SettingsRow>
        <SettingsRow label={w.approveFirst} htmlFor="welcome-approve">
          <Switch
            id="welcome-approve"
            checked={form.approveFirst}
            onCheckedChange={(approveFirst) => setForm((f) => ({ ...f, approveFirst }))}
          />
        </SettingsRow>
      </div>
      {connected ? null : (
        <p className="text-center text-caption text-muted-foreground">{w.needAccount}</p>
      )}
      <div className="flex flex-wrap justify-center gap-2">
        <Button variant="ghost" onClick={onBack}>
          {welcome.back}
        </Button>
        <Button variant="outline" onClick={() => router.push(home)}>
          {w.notNow}
        </Button>
        <Button onClick={handleTurnOn} disabled={busy || !connected || form.days.length === 0}>
          {w.turnOn}
        </Button>
      </div>
    </div>
  )
}
