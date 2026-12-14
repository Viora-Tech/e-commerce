'use client'

import { type BlocksTokens, FONT_PAIRINGS, THEME_FONTS, type Theme } from '@commerce/core/theme'
import { cn } from '@commerce/ui/lib/utils'
import { customizeContent } from '@/data/customize'
import { themesContent } from '@/data/themes'
import { useCopy } from '@/hooks/use-copy'
import { CHROME_FOCUS } from '@/lib/customize-chrome'
import FontPicker from '../font-picker'
import SettingRow from './setting-row'
import SliderField from './slider-field'

type ThemeTypeGroupProps = {
  theme: Theme
  onChange: (next: Theme) => void
}

const family = (label: string) => ({ fontFamily: `"${label}"` })

/**
 * Theme settings › Typography (Figma "Editor sidebars · Shopify copy", frame 2): the heading and
 * body fonts as two labelled pickers (a Blocks theme's own two fonts under them), then the
 * heading size, body text size and heading spacing as sliders with their number, and the ready
 * font pairings last.
 */
export default function ThemeTypeGroup({ theme, onChange }: ThemeTypeGroupProps) {
  // Hooks
  const copy = useCopy(customizeContent.themePanel)
  const themeCopy = useCopy(themesContent)

  // Helpers
  const setFonts = (patch: Partial<Theme['fonts']>) =>
    onChange({ ...theme, fonts: { ...theme.fonts, ...patch } })
  const setBlocks = (patch: Partial<BlocksTokens>) => {
    if (theme.blocks) onChange({ ...theme, blocks: { ...theme.blocks, ...patch } })
  }

  // Render logic
  const fonts = theme.fonts

  return (
    <>
      <SettingRow label={copy.headingFont}>
        <FontPicker
          compact
          label={copy.headingFont}
          kind="heading"
          value={fonts.heading}
          onChange={(heading) => setFonts({ heading })}
        />
      </SettingRow>
      <SettingRow label={copy.bodyFont}>
        <FontPicker
          compact
          label={copy.bodyFont}
          kind="body"
          value={fonts.body}
          onChange={(body) => setFonts({ body })}
        />
      </SettingRow>
      {theme.blocks ? (
        <>
          <SettingRow label={copy.blocksHeadingFont}>
            <FontPicker
              compact
              label={copy.blocksHeadingFont}
              kind="heading"
              value={theme.blocks.headingFont}
              onChange={(headingFont) => setBlocks({ headingFont })}
            />
          </SettingRow>
          <SettingRow label={copy.blocksBodyFont}>
            <FontPicker
              compact
              label={copy.blocksBodyFont}
              kind="body"
              value={theme.blocks.bodyFont}
              onChange={(bodyFont) => setBlocks({ bodyFont })}
            />
          </SettingRow>
        </>
      ) : null}
      <SliderField
        label={copy.headingSize}
        value={fonts.headingScale}
        min={0.5}
        max={2}
        step={0.05}
        scale={100}
        unit="%"
        onChange={(headingScale) => setFonts({ headingScale })}
      />
      <SliderField
        label={copy.bodySize}
        value={fonts.bodySizePx}
        min={12}
        max={22}
        step={1}
        unit="px"
        onChange={(bodySizePx) => setFonts({ bodySizePx })}
      />
      <SliderField
        label={themeCopy.typography.tracking}
        value={fonts.headingTracking}
        min={-0.05}
        max={0.1}
        step={0.01}
        unit="em"
        onChange={(headingTracking) => setFonts({ headingTracking })}
      />
      <div className="flex flex-col gap-1.5 pt-1">
        <span className="text-caption leading-[1.1875rem] text-foreground">
          {themeCopy.typography.pairings}
        </span>
        <div className="grid grid-cols-2 gap-2">
          {FONT_PAIRINGS.map((p) => {
            const active = p.heading === fonts.heading && p.body === fonts.body
            return (
              <button
                key={p.id}
                type="button"
                aria-pressed={active}
                onClick={() => setFonts({ heading: p.heading, body: p.body })}
                className={cn(
                  'flex min-w-0 flex-col items-start gap-0.5 rounded-lg border bg-card px-2.5 py-2 text-left transition-colors',
                  active
                    ? 'border-foreground ring-1 ring-foreground'
                    : 'border-border hover:bg-muted',
                  CHROME_FOCUS,
                )}
              >
                <span
                  className="w-full truncate text-caption font-semibold text-foreground"
                  style={family(THEME_FONTS[p.heading].label)}
                >
                  {THEME_FONTS[p.heading].label}
                </span>
                <span
                  className="w-full truncate text-xs text-muted-foreground"
                  style={family(THEME_FONTS[p.body].label)}
                >
                  {THEME_FONTS[p.body].label}
                </span>
              </button>
            )
          })}
        </div>
      </div>
    </>
  )
}
