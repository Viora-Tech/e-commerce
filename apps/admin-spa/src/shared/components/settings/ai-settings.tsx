'use client'

import {
  AI_FEATURES,
  type AiFeatureToggles,
  modelLabel,
  WRITING_QUALITIES,
  type WritingQuality,
} from '@commerce/ai/client'
import { AI_CREDIT_PACK } from '@commerce/core/billing'
import {
  AiIcon,
  BarChart3,
  CircleAlert,
  CreditCard,
  History,
  ShieldCheck,
} from '@commerce/ui/icons'
import { Alert, AlertDescription, AlertTitle } from '@commerce/ui/shadcn/alert'
import { Button } from '@commerce/ui/shadcn/button'
import { Progress } from '@commerce/ui/shadcn/progress'
import { RadioGroup, RadioGroupItem } from '@commerce/ui/shadcn/radio-group'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import SwitchRow from '@/components/fields/switch-row'
import DataCard from '@/components/layout/data-card'
import SaveBar from '@/components/layout/save-bar'
import SectionPageSkeleton from '@/components/layout/section-page-skeleton'
import StatusChip from '@/components/layout/status-chip'
import { SETTINGS_SKELETON_ROWS } from '@/components/settings/settings-skeleton-rows'
import { aiContent } from '@/data/ai'
import { settingsContent } from '@/data/settings'
import { settingsRowsContent } from '@/data/settings-rows'
import { useCopy, useFormat } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'
import AiActivityCard from './ai-activity-card'
import SettingsCard from './settings-card'
import SettingsDrill from './settings-drill'
import SettingsDrillPanel from './settings-drill-panel'
import SettingsRow from './settings-row'
import SettingsSectionsHome from './settings-sections-home'

type Loaded = Awaited<ReturnType<typeof api.ai.settings>>

/** First day of the month after `YYYY-MM`, as a date the formatter can print. */
function nextMonthStart(month: string): Date {
  const [y, m] = month.split('-').map(Number) as [number, number]
  return new Date(Date.UTC(m === 12 ? y + 1 : y, m === 12 ? 0 : m, 1, 6))
}

function share(used: number, limit: number | null): number {
  return limit === null || limit <= 0 ? 0 : Math.min(100, (used / limit) * 100)
}

/** At or past this share of the monthly limit the count turns amber (Figma "Near the monthly limit"). */
const NEAR_LIMIT = 90

function countTone(used: number, limit: number | null): string {
  return share(used, limit) >= NEAR_LIMIT ? 'text-warning' : 'text-muted-foreground'
}

/**
 * Settings → AI, Shopify-style (#147): rows for this month's AI use against the plan, the
 * feature switches and writing quality, what data is sent, and the Activity log of every change
 * the AI made (with Undo), each opening in place (`?open=`).
 */
export default function AiSettings() {
  // Hooks
  const copy = useCopy(aiContent)
  const rowsCopy = useCopy(settingsRowsContent)
  const settingsCopy = useCopy(settingsContent)
  const fmt = useFormat()
  const [loaded, setLoaded] = useState<Loaded | null>(null)
  const [features, setFeatures] = useState<AiFeatureToggles | null>(null)
  const [quality, setQuality] = useState<WritingQuality>('standard')
  const [failed, setFailed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [buying, setBuying] = useState(false)

  useEffect(() => {
    api.ai
      .settings()
      .then((v) => {
        setLoaded(v)
        setFeatures(v.features)
        setQuality(v.writingQuality)
      })
      .catch(() => setFailed(true))
  }, [])

  // Helpers
  // Every plan, Pro included, has a monthly credit cap; the meter always shows it.
  const meter = (used: number, limit: number) =>
    copy.settings.usage.of(fmt.number(used), fmt.number(limit))

  // Event handlers
  const handleSave = async () => {
    if (!features) return
    setBusy(true)
    try {
      const next = await api.ai.saveSettings({ features, writingQuality: quality })
      setLoaded(next)
      setFeatures(next.features)
      setQuality(next.writingQuality)
      toast.success(copy.settings.saved)
    } catch (err) {
      toast.error(errorText(err, copy.settings.failed))
    } finally {
      setBusy(false)
    }
  }

  const handleBuyCredits = async () => {
    setBuying(true)
    try {
      const bill = await api.billing.buyCredits()
      if (bill.url) window.location.assign(bill.url)
      else toast.error(copy.settings.usage.buyFailed)
    } catch (err) {
      toast.error(errorText(err, copy.settings.usage.buyFailed))
    } finally {
      setBuying(false)
    }
  }

  // Early returns
  if (failed) return <p className="text-body text-muted-foreground">{copy.settings.loadFailed}</p>

  // Render logic
  const dirty =
    loaded !== null &&
    features !== null &&
    (JSON.stringify(features) !== JSON.stringify(loaded.features) ||
      quality !== loaded.writingQuality)
  const usage = loaded?.usage
  const credits = usage ? Math.ceil(usage.total.credits) : 0
  const a = rowsCopy.ai
  const rows =
    loaded && features
      ? [
          { id: 'usage', title: a.usage, value: meter(credits, loaded.quota.credits) },
          {
            id: 'features',
            title: a.features,
            value: a.featuresValue(
              AI_FEATURES.filter((f) => features[f]).length,
              AI_FEATURES.length,
              copy.settings.quality[quality],
            ),
          },
          { id: 'privacy', title: a.privacy, value: a.privacyValue },
          { id: 'activity', title: a.activity, value: a.activityValue },
        ]
      : []

  const value: Record<string, string> = Object.fromEntries(rows.map((row) => [row.id, row.value]))

  return (
    <div className="flex flex-col gap-4">
      <SaveBar
        open={dirty}
        message={settingsCopy.general.unsaved}
        saveLabel={copy.settings.save}
        discardLabel={settingsCopy.general.discard}
        onSave={handleSave}
        onDiscard={() => {
          if (!loaded) return
          setFeatures(loaded.features)
          setQuality(loaded.writingQuality)
        }}
        saving={busy}
      />
      {!loaded || !features || !usage ? (
        <SectionPageSkeleton rows={SETTINGS_SKELETON_ROWS.ai} />
      ) : (
        <SettingsDrill
          rows={rows}
          home={
            <SettingsSectionsHome
              sections={[
                {
                  id: 'ai-usage',
                  heading: a.usageHeading,
                  rows: [
                    {
                      id: 'usage',
                      title: a.usage,
                      value: value.usage,
                      icon: <BarChart3 />,
                      hint: a.usageHint,
                    },
                  ],
                },
                {
                  id: 'ai-features',
                  heading: a.featuresHeading,
                  rows: [
                    {
                      id: 'features',
                      title: a.features,
                      value: value.features,
                      icon: <AiIcon />,
                      hint: a.featuresHint,
                    },
                    {
                      id: 'privacy',
                      title: a.privacy,
                      value: value.privacy,
                      icon: <ShieldCheck />,
                      hint: a.privacyHint,
                    },
                  ],
                },
                {
                  id: 'ai-activity',
                  heading: a.activityHeading,
                  rows: [
                    {
                      id: 'activity',
                      title: a.activity,
                      value: value.activity,
                      icon: <History />,
                      hint: a.activityHint,
                    },
                  ],
                },
              ]}
            />
          }
          backLabel={copy.settings.title}
          header={{
            title: copy.settings.title,
            subtitle: copy.settings.subtitle,
            notice: loaded.configured ? null : (
              <Alert>
                <CircleAlert />
                <AlertTitle>{copy.settings.off.title}</AlertTitle>
                <AlertDescription>{copy.settings.off.body}</AlertDescription>
              </Alert>
            ),
          }}
        >
          <SettingsDrillPanel id="usage">
            <DataCard
              title={
                <>
                  {copy.settings.usage.heading}
                  <StatusChip variant="outline" dot={false}>
                    {copy.settings.usage.plan}: {copy.settings.usage.plans[loaded.plan]}
                  </StatusChip>
                </>
              }
              subtitle={copy.settings.usage.help(
                fmt.pattern(nextMonthStart(usage.month), { day: 'numeric', month: 'long' }),
              )}
              bodyClassName="flex flex-col gap-5"
            >
              <div className="flex flex-col gap-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2 text-body">
                  <span className="text-ink-strong">{copy.settings.usage.credits}</span>
                  <span className={`tabular-nums ${countTone(credits, loaded.quota.credits)}`}>
                    {meter(credits, loaded.quota.credits)}
                  </span>
                </div>
                <Progress value={share(credits, loaded.quota.credits)} />
                <p className="text-caption text-muted-foreground">
                  {copy.settings.usage.creditsHelp}
                </p>
                {loaded.extraCredits > 0 ? (
                  <p className="text-caption text-foreground">
                    {copy.settings.usage.extra(fmt.number(Math.floor(loaded.extraCredits)))}
                  </p>
                ) : null}
              </div>
              {/* No limit, nothing to top up: the Unlimited plan offered "Buy 1,000 credits" (#176). */}
              {loaded.quota.credits === null ? null : (
                <Button
                  variant="outline"
                  className="self-end"
                  loading={buying}
                  onClick={handleBuyCredits}
                >
                  <CreditCard aria-hidden="true" />
                  {copy.settings.usage.buy(fmt.money(AI_CREDIT_PACK.pricePaise))}
                </Button>
              )}
            </DataCard>
          </SettingsDrillPanel>
          <SettingsDrillPanel id="features">
            <SettingsCard
              title={copy.settings.features.heading}
              description={copy.settings.features.help}
            >
              {AI_FEATURES.map((feature) => (
                <SwitchRow
                  key={feature}
                  id={`ai-${feature}`}
                  label={copy.settings.features[feature].label}
                  description={copy.settings.features[feature].help}
                  checked={features[feature]}
                  onChange={(on) => setFeatures({ ...features, [feature]: on })}
                  weight="semibold"
                  divided
                >
                  <span className="text-caption text-muted-foreground tabular-nums">
                    {copy.settings.usage.requestCount(usage.byFeature[feature].calls)}
                  </span>
                </SwitchRow>
              ))}
              <SettingsRow
                label={copy.settings.quality.label}
                description={copy.settings.quality.help}
              >
                <RadioGroup
                  value={quality}
                  onValueChange={(v) => setQuality(v as WritingQuality)}
                  className="flex flex-wrap gap-4"
                >
                  {WRITING_QUALITIES.map((q) => (
                    <label key={q} htmlFor={`ai-quality-${q}`} className="flex items-center gap-2">
                      <RadioGroupItem id={`ai-quality-${q}`} value={q} />
                      <span className="text-body">{copy.settings.quality[q]}</span>
                    </label>
                  ))}
                </RadioGroup>
              </SettingsRow>
            </SettingsCard>
          </SettingsDrillPanel>
          <SettingsDrillPanel id="privacy">
            <DataCard
              title={
                <>
                  <ShieldCheck className="size-5 text-primary" aria-hidden="true" />
                  {copy.settings.privacy.heading}
                </>
              }
              bodyClassName="flex flex-col gap-3"
            >
              <ul className="flex list-disc flex-col gap-1.5 pl-5 text-body text-ink-strong">
                {copy.settings.privacy.lines.map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
              {loaded.configured ? (
                <p className="text-caption text-muted-foreground">
                  {copy.settings.privacy.model(
                    modelLabel(loaded.models.fast),
                    modelLabel(loaded.models.strong),
                  )}
                </p>
              ) : null}
            </DataCard>
          </SettingsDrillPanel>
          <SettingsDrillPanel id="activity">
            <AiActivityCard />
          </SettingsDrillPanel>
        </SettingsDrill>
      )}
    </div>
  )
}
