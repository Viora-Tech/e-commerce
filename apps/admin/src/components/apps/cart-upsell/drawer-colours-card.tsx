'use client'

import {
  DRAWER_COLOUR_KEYS,
  type DrawerColourKey,
  type DrawerColours,
} from '@commerce/core/cart-upsell'
import { RotateCcw } from '@commerce/ui/icons'
import SwitchRow from '@/components/fields/switch-row'
import DataCard from '@/components/layout/data-card'
import { cartUpsellSettingsContent } from '@/data/cart-upsell-settings'
import { useCopy } from '@/hooks/use-copy'
import ColourRow from './colour-row'

type DrawerColoursCardProps = {
  value: DrawerColours
  /** The theme's four colours as `#rrggbb` (what the rows start from and Reset puts back). */
  theme: Record<DrawerColourKey, string>
  onChange: (next: DrawerColours) => void
}

const LIST = 'flex flex-col divide-y divide-line overflow-hidden rounded-lg border border-line'

/**
 * The Settings page's Drawer colours card: the "Use theme colours" switch. On, the theme's four
 * colours read-only; off, four editable rows (Button, Button text, Progress bar & savings,
 * Drawer background), each starting from the theme, and Reset to theme.
 */
export default function DrawerColoursCard({ value, theme, onChange }: DrawerColoursCardProps) {
  // Hooks
  const { colours: copy } = useCopy(cartUpsellSettingsContent)

  // Helpers
  const colourOf = (k: DrawerColourKey) => value[k] ?? theme[k]

  // Event handlers
  const handleUseTheme = (on: boolean) => {
    if (on) return onChange({ ...value, useTheme: true })
    // Off: every colour not picked yet starts from the theme's.
    const next: DrawerColours = { ...value, useTheme: false }
    for (const k of DRAWER_COLOUR_KEYS) next[k] = value[k] ?? theme[k]
    onChange(next)
  }

  const handleReset = () => onChange({ useTheme: false, ...theme })

  // Render logic
  const own = !value.useTheme
  return (
    <DataCard title={copy.title} subtitle={copy.intro}>
      <div className="flex flex-col gap-4">
        <SwitchRow
          id="cu-colours-theme"
          label={copy.useTheme}
          description={own ? copy.offHelp : copy.onHelp}
          checked={value.useTheme}
          onChange={handleUseTheme}
          weight="medium"
          className="rounded-lg border border-line px-4 py-3"
        />
        <div className="flex flex-col gap-2">
          <div className="flex items-center justify-between gap-3">
            <span className="text-caption text-muted-foreground">
              {own ? copy.yours : copy.fromTheme}
            </span>
            {own ? (
              <button
                type="button"
                onClick={handleReset}
                className="inline-flex cursor-pointer items-center gap-1.5 text-caption text-foreground underline underline-offset-4 hover:text-ink-strong"
              >
                <RotateCcw aria-hidden className="size-3.5" />
                {copy.reset}
              </button>
            ) : null}
          </div>
          <div className={LIST}>
            {DRAWER_COLOUR_KEYS.map((k) => (
              <ColourRow
                key={k}
                label={copy.names[k]}
                value={own ? colourOf(k) : theme[k]}
                themeValue={theme[k]}
                onChange={own ? (hex) => onChange({ ...value, [k]: hex }) : undefined}
              />
            ))}
          </div>
        </div>
        <p className="text-caption text-muted-foreground">{own ? copy.offNote : copy.onNote}</p>
      </div>
    </DataCard>
  )
}
