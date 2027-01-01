'use client'

import { ACCENT_PRESETS, DEFAULT_ACCENT } from '@commerce/core/admin-accent'
import { CheckIcon, Save } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import { useTheme } from 'next-themes'
import { useState } from 'react'
import { toast } from 'sonner'
import PageHeader from '@/components/layout/page-header'
import SectionPageSkeleton from '@/components/layout/section-page-skeleton'
import { SETTINGS_SKELETON_ROWS } from '@/components/settings/settings-skeleton-rows'
import LoadFailed from '@/components/states/load-failed'
import { appearanceContent } from '@/data/appearance'
import { useCopy } from '@/hooks/use-copy'
import { useLoad } from '@/hooks/use-load'
import { writeAccentCookie } from '@/lib/accent-cookie'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'
import { useRouter } from '@/lib/navigation'
import type { ProductLayout } from '@/lib/product-layout'
import AccentPicker from './accent-picker'
import AccentPreview from './accent-preview'
import ProductLayoutField from './product-layout-field'
import SettingsCard from './settings-card'
import SettingsDrill from './settings-drill'
import SettingsDrillPanel from './settings-drill-panel'
import ThemeModeField from './theme-mode-field'

type Loaded = Awaited<ReturnType<typeof api.appearance.get>>

type AppearanceSettingsProps = {
  /** The member's product page layout, read from the cookie on the server. Account › Appearance
   *  passes it to show that card too; Settings › Appearance leaves it out. */
  productLayout?: ProductLayout
}

/**
 * Settings › Appearance and Account › Appearance, Shopify-style (#147): rows for the theme mode,
 * the member's admin accent (with the owner's store default) and, on Account, the product page
 * layout, each opening in place (`?open=`).
 */
export default function AppearanceSettings({ productLayout }: AppearanceSettingsProps) {
  // Hooks
  const copy = useCopy(appearanceContent)
  const router = useRouter()
  const { theme } = useTheme()
  const [loaded, setLoaded] = useState<Loaded | null>(null)
  const [draft, setDraft] = useState(DEFAULT_ACCENT)
  const [busy, setBusy] = useState<string | null>(null)
  const { failed, retry } = useLoad(async () => {
    const r = await api.appearance.get()
    setLoaded(r)
    setDraft(r.effective ?? DEFAULT_ACCENT)
    return r
  })

  // Derived
  /** "Blue" for a preset, the hex code for anything else. */
  function colourName(hex: string | null): string {
    const value = hex ?? DEFAULT_ACCENT
    const preset = ACCENT_PRESETS.find((p) => p.hex === value)
    return preset ? (copy.accent.presets[preset.id] ?? value) : value
  }
  /** The theme row's value: "Light", "Dark" or "System". */
  function modeName(theme: string | undefined): string {
    if (theme === 'light') return copy.mode.light
    if (theme === 'dark') return copy.mode.dark
    return copy.mode.system
  }
  function sourceLine(loaded: Loaded): string {
    if (loaded.mine) return copy.accent.source.mine
    if (loaded.storeDefault) return copy.accent.source.store
    return copy.accent.source.default
  }

  // Helpers
  /** Stores the answer, caches it for the next server render and re-renders the layout. */
  const run = async (action: string, save: () => Promise<Loaded>, done: string) => {
    setBusy(action)
    try {
      const r = await save()
      setLoaded(r)
      setDraft(r.effective ?? DEFAULT_ACCENT)
      writeAccentCookie(r.organizationId, r.effective)
      router.refresh()
      toast.success(done)
    } catch (err) {
      toast.error(errorText(err, copy.accent.failed))
    } finally {
      setBusy(null)
    }
  }

  // Event handlers
  const handleSave = () =>
    run('save', () => api.appearance.setMine({ accent: draft }), copy.accent.saved)
  const handleReset = () =>
    run('reset', () => api.appearance.setMine({ accent: null }), copy.accent.resetDone)
  const handleStoreDefault = () =>
    run('storeDefault', () => api.appearance.setStoreDefault({ accent: draft }), copy.store.saved)
  const handleStoreReset = () =>
    run('storeReset', () => api.appearance.setStoreDefault({ accent: null }), copy.store.resetDone)

  // Early returns
  if (failed && !loaded) return <LoadFailed failed={failed} onRetry={retry} />
  if (!loaded) return <SectionPageSkeleton rows={SETTINGS_SKELETON_ROWS.appearance} />

  // Render logic
  const unchanged = draft === (loaded.effective ?? DEFAULT_ACCENT)
  const storeUnchanged = draft === (loaded.storeDefault ?? DEFAULT_ACCENT)
  const rows = [
    { id: 'mode', title: copy.mode.heading, value: modeName(theme) },
    {
      id: 'accent',
      title: copy.accent.heading,
      value: colourName(loaded.effective),
    },
    ...(productLayout ? [{ id: 'layout', title: copy.productLayout.heading }] : []),
  ]

  return (
    <div className="flex flex-col gap-4">
      <PageHeader title={copy.title} subtitle={copy.intro} />
      <SettingsDrill rows={rows} backLabel={copy.title}>
        <SettingsDrillPanel id="mode">
          <SettingsCard title={copy.mode.heading} description={copy.mode.body}>
            <ThemeModeField />
          </SettingsCard>
        </SettingsDrillPanel>
        <SettingsDrillPanel id="accent">
          <SettingsCard
            title={copy.accent.heading}
            description={copy.accent.body}
            bodyClassName="gap-4"
          >
            <AccentPicker value={draft} onChange={setDraft} help={sourceLine(loaded)} />
            <div className="flex flex-wrap items-center gap-2">
              <Button
                onClick={handleSave}
                loading={busy === 'save'}
                disabled={busy !== null || unchanged}
              >
                <Save aria-hidden="true" />
                {copy.accent.save}
              </Button>
              <Button
                variant="ghost"
                onClick={handleReset}
                loading={busy === 'reset'}
                disabled={busy !== null || !loaded.mine}
              >
                {copy.accent.reset}
              </Button>
            </div>
            <p className="text-caption text-muted-foreground">{copy.accent.resetHelp}</p>
          </SettingsCard>
          <SettingsCard title={copy.preview.heading}>
            <AccentPreview accent={draft} />
          </SettingsCard>
          {loaded.canSetStoreDefault ? (
            <SettingsCard
              title={copy.store.heading}
              description={copy.store.body}
              bodyClassName="gap-4"
            >
              <p className="text-body text-foreground">
                {copy.store.current(colourName(loaded.storeDefault))}
              </p>
              <div className="flex flex-wrap items-center justify-end gap-2">
                <Button
                  variant="outline"
                  onClick={handleStoreDefault}
                  loading={busy === 'storeDefault'}
                  disabled={busy !== null || storeUnchanged}
                >
                  <CheckIcon aria-hidden="true" />
                  {copy.store.apply}
                </Button>
                <Button
                  variant="ghost"
                  onClick={handleStoreReset}
                  loading={busy === 'storeReset'}
                  disabled={busy !== null || !loaded.storeDefault}
                >
                  {copy.store.reset}
                </Button>
              </div>
            </SettingsCard>
          ) : null}
        </SettingsDrillPanel>
        {productLayout ? (
          <SettingsDrillPanel id="layout">
            <SettingsCard title={copy.productLayout.heading} description={copy.productLayout.body}>
              <ProductLayoutField initial={productLayout} />
              <p className="text-caption text-muted-foreground">{copy.productLayout.help}</p>
            </SettingsCard>
          </SettingsDrillPanel>
        ) : null}
      </SettingsDrill>
    </div>
  )
}
