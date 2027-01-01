'use client'

import type { AutopilotView } from '@commerce/api'
import { AUTOPILOT_GOALS, AUTOPILOT_LIMITS, type AutopilotSettings } from '@commerce/core/marketing'
import { BadgePercent, Megaphone, Send, ShieldCheck, Sparkle, TargetIcon } from '@commerce/ui/icons'
import { Switch } from '@commerce/ui/shadcn/switch'
import { Tooltip, TooltipContent, TooltipTrigger } from '@commerce/ui/shadcn/tooltip'
import { useState } from 'react'
import { toast } from 'sonner'
import { growthAutopilotContent } from '@/data/growth-home'
import { useCopy, useFormat } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'
import AutopilotConfigPill from './autopilot-config-pill'
import AutopilotConfigRow from './autopilot-config-row'
import AutopilotGoalsField from './autopilot-goals-field'
import AutopilotNumberField from './autopilot-number-field'

type AutopilotConfigProps = {
  settings: AutopilotSettings
  onSaved: (next: AutopilotView) => void
}

/**
 * Shopify's Autopilot "Configuration": a heading, then one row per setting with its value as a
 * grey pill on the right that opens a small editor. Ours: Autopilot on or off, goals, emails and
 * campaigns per week, the largest discount, and Permissions (every campaign waits for approval).
 */
export default function AutopilotConfig({ settings, onSaved }: AutopilotConfigProps) {
  // Hooks
  const copy = useCopy(growthAutopilotContent)
  const fmt = useFormat()
  const [toggling, setToggling] = useState(false)

  // Helpers
  const save = async (patch: Partial<AutopilotSettings>, done: string) => {
    try {
      onSaved(await api.marketing.autopilot.saveSettings({ ...settings, ...patch }))
      toast.success(done)
    } catch (err) {
      toast.error(errorText(err, copy.failed))
      throw err
    }
  }

  /** The editor behind a number pill; on failure the toast says so and it stays open. */
  const number =
    (
      label: string,
      key: 'maxMessagesPerWeek' | 'maxCampaignsPerWeek' | 'maxDiscountPercent',
      min: number,
      help?: string,
    ) =>
    (close: () => void) => (
      <AutopilotNumberField
        label={label}
        help={help}
        value={settings[key]}
        min={min}
        max={AUTOPILOT_LIMITS[key]}
        saveLabel={copy.settings.save}
        onSave={async (next) => {
          await save({ [key]: next }, copy.settings.saved).then(close, () => undefined)
        }}
      />
    )

  // Event handlers
  const handleToggle = async (on: boolean) => {
    setToggling(true)
    try {
      await save({ enabled: on }, on ? copy.status.turnedOn : copy.status.turnedOff)
    } catch {
      // The toast already said so.
    } finally {
      setToggling(false)
    }
  }

  // Render logic
  const c = copy.config
  const s = copy.settings
  const saved = s.saved

  return (
    <section className="flex flex-col gap-4">
      <h2 className="text-body-strong text-foreground">{copy.sections.configuration}</h2>
      <AutopilotConfigRow icon={Sparkle} label={c.status}>
        <span className="flex items-center gap-2 text-caption text-muted-foreground">
          {settings.enabled ? copy.status.on : copy.status.off}
          <Switch
            aria-label={c.status}
            checked={settings.enabled}
            disabled={toggling}
            onCheckedChange={(on) => void handleToggle(on)}
          />
        </span>
      </AutopilotConfigRow>
      <AutopilotConfigRow icon={TargetIcon} label={c.goals}>
        <AutopilotConfigPill label={c.goals} value={c.goalsValue(settings.goals.length)}>
          {(close) => (
            <AutopilotGoalsField
              value={settings.goals.filter((g) => AUTOPILOT_GOALS.includes(g))}
              onSave={async (goals) => {
                await save({ goals }, saved).then(close, () => undefined)
              }}
            />
          )}
        </AutopilotConfigPill>
      </AutopilotConfigRow>
      <AutopilotConfigRow icon={Send} label={c.emails}>
        <AutopilotConfigPill label={c.emails} value={fmt.number(settings.maxMessagesPerWeek)}>
          {number(s.messages, 'maxMessagesPerWeek', 0, s.messagesHelp)}
        </AutopilotConfigPill>
      </AutopilotConfigRow>
      <AutopilotConfigRow icon={Megaphone} label={c.campaigns}>
        <AutopilotConfigPill label={c.campaigns} value={fmt.number(settings.maxCampaignsPerWeek)}>
          {number(s.campaigns, 'maxCampaignsPerWeek', 1)}
        </AutopilotConfigPill>
      </AutopilotConfigRow>
      <AutopilotConfigRow icon={BadgePercent} label={c.discount}>
        <AutopilotConfigPill
          label={c.discount}
          value={c.discountValue(settings.maxDiscountPercent)}
        >
          {number(s.discount, 'maxDiscountPercent', 0, s.discountHelp)}
        </AutopilotConfigPill>
      </AutopilotConfigRow>
      <AutopilotConfigRow icon={ShieldCheck} label={c.permissions}>
        <Tooltip>
          <TooltipTrigger
            render={
              <span
                // biome-ignore lint/a11y/noNoninteractiveTabindex: the explanation must open from the keyboard too
                tabIndex={0}
                className="inline-flex h-7 items-center rounded-lg bg-muted px-2.5 text-caption font-medium text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              />
            }
          >
            {c.permissionsValue}
          </TooltipTrigger>
          <TooltipContent>{c.permissionsHelp}</TooltipContent>
        </Tooltip>
      </AutopilotConfigRow>
    </section>
  )
}
