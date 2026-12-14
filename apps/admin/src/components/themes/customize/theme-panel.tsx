'use client'

import { applyThemePreset, type Theme } from '@commerce/core/theme'
import { ExternalLink, InfoIcon } from '@commerce/ui/icons'
import { cn } from '@commerce/ui/lib/utils'
import { Button } from '@commerce/ui/shadcn/button'
import { useState } from 'react'
import { createPortal } from 'react-dom'
import { customizeContent } from '@/data/customize'
import { themesContent } from '@/data/themes'
import { useCopy } from '@/hooks/use-copy'
import { CHROME_FOCUS, CHROME_TRANSITION } from '@/lib/customize-chrome'
import { useSchemeEdit } from '@/lib/customize-panel'
import { routes } from '@/lib/routes'
import BrandSettings from '../brand-settings'
import CardSettings from '../card-settings'
import CartSettings from '../cart-settings'
import CustomCssSettings from '../custom-css-settings'
import LayoutSettings from '../layout-settings'
import SocialSettings from '../social-settings'
import ThemePresets from '../theme-presets'
import PanelTitle from './panel-title'
import SchemeEditor from './scheme-editor'
import ThemeButtonsGroup from './theme-buttons-group'
import ThemeColoursGroup from './theme-colours-group'
import ThemeDarkModeGroup from './theme-dark-mode-group'
import ThemeGroupRow from './theme-group-row'
import ThemeSchemeCards from './theme-scheme-cards'
import ThemeTypeGroup from './theme-type-group'

type ThemePanelProps = {
  theme: Theme
  /** Which mode's colours the swatches edit; follows the canvas's light/dark switch. */
  mode: 'light' | 'dark'
  onChange: (next: Theme) => void
  /** The canvas's light/dark switch, shown in Dark mode. Left out, the switch is not shown. */
  onMode?: ((mode: 'light' | 'dark') => void) | undefined
}

type Group =
  | 'brand'
  | 'colours'
  | 'shared'
  | 'dark'
  | 'typography'
  | 'buttons'
  | 'layout'
  | 'cards'
  | 'cart'
  | 'social'
  | 'css'
  | 'style'

/** The groups, top to bottom (Figma "Editor sidebars · Shopify copy", frame 2). */
const GROUPS: Group[] = [
  'brand',
  'colours',
  'shared',
  'dark',
  'typography',
  'buttons',
  'layout',
  'cards',
  'cart',
  'social',
  'css',
  'style',
]

const HELP = 'text-xs leading-4 text-muted-foreground'

/**
 * The editor's Theme settings panel, Shopify's accordion (Figma "Editor sidebars · Shopify
 * copy", frames 2 to 4): one 3rem row per group (Logo and favicon, Colours, Shared colours, Dark
 * mode, Typography, Buttons, Layout, Product cards, Cart, Social media, Custom CSS, Theme style),
 * one open at a time, then Checkout branding, which opens Settings. Plain words only: no token
 * or variable names. Picking a preset in Theme style restyles the preview at once and offers
 * Undo (Figma 697:6170).
 */
export default function ThemePanel({ theme, mode, onChange, onMode }: ThemePanelProps) {
  // Hooks
  const copy = useCopy(customizeContent.themePanel)
  const panels = useCopy(customizeContent.panels)
  const labels = useCopy(themesContent)
  const edit = useSchemeEdit()
  /** The one open group; none at first. */
  const [open, setOpen] = useState<Group | null>(null)
  /** The theme as it was before the last preset was picked, for Undo. */
  const [beforePreset, setBeforePreset] = useState<Theme | null>(null)

  // Helpers
  const titleOf = (g: Group) =>
    g === 'colours' || g === 'typography' || g === 'buttons'
      ? copy[g]
      : g === 'shared'
        ? copy.sharedColours
        : g === 'dark'
          ? copy.darkMode
          : g === 'style'
            ? copy.themeStyle
            : copy.rows[g]

  const pristine = () =>
    JSON.stringify(applyThemePreset(theme, theme.preset)) === JSON.stringify(theme)
  const body = (g: Group) =>
    g === 'brand' ? (
      <BrandSettings theme={theme} onChange={onChange} />
    ) : g === 'colours' ? (
      <>
        <p className={HELP}>{copy.coloursIntro}</p>
        <h3 className="pt-1 text-caption leading-[1.1875rem] font-semibold text-foreground">
          {copy.schemesHeading}
        </h3>
        <ThemeSchemeCards theme={theme} mode={mode} />
      </>
    ) : g === 'shared' ? (
      <ThemeColoursGroup theme={theme} mode={mode} onChange={onChange} />
    ) : g === 'dark' ? (
      <ThemeDarkModeGroup theme={theme} mode={mode} onChange={onChange} onMode={onMode} />
    ) : g === 'typography' ? (
      <ThemeTypeGroup theme={theme} onChange={onChange} />
    ) : g === 'buttons' ? (
      <ThemeButtonsGroup theme={theme} onChange={onChange} />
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
      <>
        <div className="flex items-center justify-between gap-2">
          <p className={HELP}>{copy.themeStyleHelp}</p>
          <Button
            variant="ghost"
            size="xs"
            onClick={handleReset}
            disabled={pristine()}
            title={copy.resetHelp}
            className="shrink-0 text-muted-foreground"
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
      </>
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
  return (
    <>
      {edit.editing && edit.slot
        ? createPortal(
            <SchemeEditor
              theme={theme}
              schemeId={edit.editing}
              onChange={onChange}
              onClose={edit.close}
            />,
            edit.slot,
          )
        : null}
      <PanelTitle title={panels.theme} size="md" />
      <div className="-mt-1 flex flex-col border-t border-border">
        {GROUPS.map((g) => (
          <ThemeGroupRow
            key={g}
            title={titleOf(g)}
            open={open === g}
            onOpenChange={(next) => setOpen(next ? g : null)}
          >
            {body(g)}
          </ThemeGroupRow>
        ))}
        <a
          href={routes.settings.checkout()}
          target="_blank"
          rel="noreferrer"
          className={cn(
            'flex h-12 w-full items-center gap-2 border-b border-border px-4 text-left hover:bg-muted/60',
            CHROME_TRANSITION,
            CHROME_FOCUS,
          )}
        >
          <span className="min-w-0 flex-1 truncate text-sm leading-5 font-semibold text-foreground">
            {copy.rows.checkout}
          </span>
          <ExternalLink
            aria-label={copy.newTab}
            className="size-4 shrink-0 text-muted-foreground"
          />
        </a>
      </div>
    </>
  )
}
