'use client'

import { applyThemePreset, type Theme } from '@commerce/core/theme'
import { CreditCard, ExternalLink, InfoIcon } from '@commerce/ui/icons'
import { cn } from '@commerce/ui/lib/utils'
import { Button } from '@commerce/ui/shadcn/button'
import { useState } from 'react'
import { customizeContent } from '@/data/customize'
import { themesContent } from '@/data/themes'
import { useCopy } from '@/hooks/use-copy'
import { CHROME_FOCUS } from '@/lib/customize-chrome'
import { routes } from '@/lib/routes'
import { type ThemeGroup, themeGroupSummary } from '@/lib/theme-panel-summary'
import BlocksStyleSettings from '../blocks-style-settings'
import BrandSettings from '../brand-settings'
import CardSettings from '../card-settings'
import CartSettings from '../cart-settings'
import CustomCssSettings from '../custom-css-settings'
import LayoutSettings from '../layout-settings'
import SocialSettings from '../social-settings'
import ThemePresets from '../theme-presets'
import FoldedGroup from './folded-group'
import PanelTitle from './panel-title'
import SettingsSegmented from './settings-segmented'
import ThemeButtonsGroup from './theme-buttons-group'
import ThemeColoursGroup from './theme-colours-group'
import ThemeSchemeCards from './theme-scheme-cards'
import ThemeTypeGroup from './theme-type-group'

type ThemePanelProps = {
  theme: Theme
  /** Which mode's colours the swatches edit; follows the canvas's light/dark switch. */
  mode: 'light' | 'dark'
  onChange: (next: Theme) => void
  /** The Scheme switch; it also flips the canvas. Left out, the switch is not shown. */
  onMode?: ((mode: 'light' | 'dark') => void) | undefined
}

/** The groups folded under "More settings", in Figma 1233:312's order; Colours sit open above. */
const FOLDED: Exclude<ThemeGroup, 'colours'>[] = [
  'typography',
  'buttons',
  'layout',
  'cards',
  'cart',
  'social',
  'brand',
  'css',
]

const ROW = `flex w-full items-center gap-2 border-t border-border py-3 text-left ${CHROME_FOCUS}`
const HEADING = 'text-xs leading-[1.0625rem] font-medium text-foreground'

/**
 * The editor's Theme settings panel (Figma 1233:312, the "Core" design): Preview mode, the
 * palette (preset tiles with Reset), the page colours as swatches and the colour schemes as
 * cards, all open; then "More settings" folded one row per group (Typography, Buttons, Layout,
 * Product cards, Cart, Social media, Logo & favicon, Custom CSS) with what each is set to now,
 * and Checkout branding in Settings. Plain words only: no token or variable names. Picking a
 * preset restyles the preview at once and offers Undo (Figma 697:6170).
 */
export default function ThemePanel({ theme, mode, onChange, onMode }: ThemePanelProps) {
  // Hooks
  const copy = useCopy(customizeContent.themePanel)
  const panels = useCopy(customizeContent.panels)
  const labels = useCopy(themesContent)
  const blocksCopy = useCopy(themesContent.blocksStyle)
  /** The theme as it was before the last preset was picked, for Undo. */
  const [beforePreset, setBeforePreset] = useState<Theme | null>(null)

  // Helpers
  const nameOf = (g: ThemeGroup) =>
    g === 'colours'
      ? copy.colours
      : g === 'typography'
        ? copy.typography
        : g === 'buttons'
          ? copy.buttons
          : copy.rows[g]

  // Helpers
  const groupBody = (g: Exclude<ThemeGroup, 'colours'>) =>
    g === 'typography' ? (
      <ThemeTypeGroup theme={theme} onChange={onChange} />
    ) : g === 'buttons' ? (
      <ThemeButtonsGroup theme={theme} mode={mode} onChange={onChange} />
    ) : g === 'layout' ? (
      <LayoutSettings theme={theme} onChange={onChange} />
    ) : g === 'cards' ? (
      <CardSettings theme={theme} onChange={onChange} />
    ) : g === 'cart' ? (
      <CartSettings theme={theme} onChange={onChange} />
    ) : g === 'social' ? (
      <SocialSettings theme={theme} onChange={onChange} />
    ) : g === 'css' ? (
      <CustomCssSettings theme={theme} onChange={onChange} />
    ) : (
      <BrandSettings theme={theme} onChange={onChange} />
    )

  // Event handlers
  const handlePreset = (next: Theme) => {
    setBeforePreset(theme)
    onChange(next)
  }

  const handleUndoPreset = () => {
    if (beforePreset) onChange(beforePreset)
    setBeforePreset(null)
  }

  const handleReset = () => {
    setBeforePreset(null)
    onChange(applyThemePreset(theme, theme.preset))
  }

  // Render logic
  const pristine = JSON.stringify(applyThemePreset(theme, theme.preset)) === JSON.stringify(theme)

  return (
    <>
      <PanelTitle title={panels.theme} />
      <div className="-mt-3 flex flex-col gap-4 px-4 pb-4">
        <p className="text-xs leading-[1.0625rem] text-muted-foreground">{copy.intro}</p>
        {onMode && theme.darkMode.enabled ? (
          <SettingsSegmented
            label={copy.previewMode}
            value={mode}
            options={[
              { value: 'light' as const, label: copy.schemes.light },
              { value: 'dark' as const, label: copy.schemes.dark },
            ]}
            onChange={onMode}
          />
        ) : null}
        <section className="flex flex-col gap-2">
          <div className="flex items-center justify-between gap-2">
            <h3 className={HEADING}>{copy.palette}</h3>
            <Button
              variant="ghost"
              size="xs"
              onClick={handleReset}
              disabled={pristine}
              title={copy.resetHelp}
              className="text-muted-foreground"
            >
              {copy.reset}
            </Button>
          </div>
          <ThemePresets theme={theme} onChange={handlePreset} compact />
          {beforePreset ? (
            <p
              role="status"
              className="flex gap-2 rounded-lg border border-info-border bg-info-soft p-3 text-xs leading-[1.0625rem] text-info"
            >
              <InfoIcon aria-hidden className="mt-px size-3.5 shrink-0" />
              <span>
                {copy.presetApplied(labels.presets.items[theme.preset].label)}{' '}
                <button
                  type="button"
                  onClick={handleUndoPreset}
                  className={`font-semibold underline underline-offset-2 ${CHROME_FOCUS}`}
                >
                  {copy.undo}
                </button>
              </span>
            </p>
          ) : null}
        </section>
        {theme.blocks ? (
          <section className="flex flex-col gap-3">
            <h3 className={HEADING}>{blocksCopy.heading}</h3>
            <p className="text-xs leading-[1.0625rem] text-muted-foreground">{blocksCopy.help}</p>
            <BlocksStyleSettings theme={theme} onChange={onChange} />
          </section>
        ) : null}
        <section className="flex flex-col gap-3">
          <h3 className={HEADING}>{copy.colours}</h3>
          <ThemeColoursGroup theme={theme} mode={mode} onChange={onChange} />
        </section>
        {theme.schemes.length > 1 ? (
          <section className="flex flex-col gap-2">
            <h3 className={HEADING}>{copy.colourSchemes}</h3>
            <ThemeSchemeCards theme={theme} mode={mode} onChange={onChange} />
          </section>
        ) : null}
        <section className="flex flex-col">
          <h3 className={cn(HEADING, 'pb-2 text-muted-foreground')}>{copy.moreSettings}</h3>
          {FOLDED.map((g) => (
            <FoldedGroup
              key={g}
              title={nameOf(g)}
              summary={themeGroupSummary(g, theme, copy, (r) => labels.cards.ratios[r])}
            >
              <p className="text-xs leading-[1.0625rem] text-muted-foreground">{copy.help[g]}</p>
              <div className="flex flex-col gap-4">{groupBody(g)}</div>
            </FoldedGroup>
          ))}
          <a href={routes.settings.checkout()} target="_blank" rel="noreferrer" className={ROW}>
            <CreditCard aria-hidden className="size-4 shrink-0 text-muted-foreground" />
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="truncate text-sm leading-5 text-foreground">
                {copy.rows.checkout}
              </span>
              <span className="truncate text-xs leading-[1.0625rem] text-muted-foreground">
                {copy.summary.checkout}
              </span>
            </span>
            <ExternalLink
              aria-label={copy.newTab}
              className="size-3.5 shrink-0 text-muted-foreground"
            />
          </a>
        </section>
      </div>
    </>
  )
}
