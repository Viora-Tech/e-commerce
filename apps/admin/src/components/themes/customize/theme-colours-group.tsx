'use client'

import {
  type BlocksTokens,
  type StatusColors,
  schemeFor,
  type Theme,
  themeContrastWarnings,
} from '@commerce/core/theme'
import { Popover, PopoverContent, PopoverTrigger } from '@commerce/ui/shadcn/popover'
import { customizeContent } from '@/data/customize'
import { themesContent } from '@/data/themes'
import { useCopy } from '@/hooks/use-copy'
import { CHROME_FOCUS } from '@/lib/customize-chrome'
import ContrastWarnings from '../contrast-warnings'
import SettingRow from './setting-row'
import SettingsSegmented from './settings-segmented'
import SwatchRow from './swatch-row'

type ThemeColoursGroupProps = {
  theme: Theme
  /** Which mode's colours the rows edit; follows the canvas's light/dark switch. */
  mode: 'light' | 'dark'
  onChange: (next: Theme) => void
}

type Role =
  | 'button'
  | 'accent'
  | 'background'
  | 'text'
  | 'textMuted'
  | 'line'
  | 'surface'
  | 'buttonText'

/** The main four, in Figma's order; Buttons follows them. */
const MAIN: { role: Role; key: 'brand' | 'accent' | 'background' | 'text' }[] = [
  { role: 'button', key: 'brand' },
  { role: 'accent', key: 'accent' },
  { role: 'background', key: 'background' },
  { role: 'text', key: 'text' },
]

/** The page scheme's other colours, after Buttons. */
const OTHER: Exclude<Role, 'button' | 'accent' | 'background' | 'text'>[] = [
  'textMuted',
  'line',
  'surface',
  'buttonText',
]

const STATUS: (keyof StatusColors)[] = ['success', 'danger', 'sale']

/**
 * Theme settings › Shared colours (Figma "Editor sidebars · Shopify copy", frame 3): each colour
 * a name on the left and one swatch-and-code box on the right. Brand, Accent, Background, Text,
 * Buttons, the page scheme's other colours, a Blocks theme's base, accent and border, and the
 * status colours; any pair too low in contrast is flagged under them.
 */
export default function ThemeColoursGroup({ theme, mode, onChange }: ThemeColoursGroupProps) {
  // Hooks
  const copy = useCopy(customizeContent.themePanel)
  const themeCopy = useCopy(themesContent)

  // Helpers
  const setRole = (role: Role, hex: string) => {
    const id = schemeFor(theme, mode).id
    onChange({
      ...theme,
      schemes: theme.schemes.map((s) => (s.id === id ? { ...s, [role]: hex } : s)),
    })
  }
  const setBlocks = (patch: Partial<BlocksTokens>) => {
    if (theme.blocks) onChange({ ...theme, blocks: { ...theme.blocks, ...patch } })
  }
  const setStatus = (key: keyof StatusColors, hex: string) => {
    const status = mode === 'light' ? theme.shared : theme.sharedDark
    const next = { ...status, [key]: hex }
    onChange(mode === 'light' ? { ...theme, shared: next } : { ...theme, sharedDark: next })
  }

  // Render logic
  const scheme = schemeFor(theme, mode)
  const status = mode === 'light' ? theme.shared : theme.sharedDark
  const fill = theme.buttons.colour === 'brand' ? scheme.button : scheme.text

  return (
    <>
      <p className="text-xs leading-4 text-muted-foreground">
        {copy.sharedHelp(scheme.name, copy.schemeModes[mode])}
      </p>
      {MAIN.map(({ role, key }) => (
        <SwatchRow
          key={role}
          label={copy.swatches[key]}
          value={scheme[role]}
          onChange={(hex) => setRole(role, hex)}
        />
      ))}
      <SettingRow label={copy.swatches.buttons}>
        <Popover>
          <PopoverTrigger
            aria-label={`${copy.swatches.buttons} ${fill}`}
            className={`flex h-8 w-full min-w-0 items-center gap-2 rounded-lg border border-input bg-input-surface px-2 text-left shadow-input hover:border-border-strong ${CHROME_FOCUS}`}
          >
            <span
              aria-hidden
              className="size-4 shrink-0 rounded-[0.25rem] border border-border"
              style={{ backgroundColor: fill }}
            />
            <span className="min-w-0 flex-1 truncate text-caption text-foreground uppercase tabular-nums">
              {fill}
            </span>
          </PopoverTrigger>
          <PopoverContent align="end" className="w-64 max-w-[calc(100vw-2rem)]">
            <SettingsSegmented
              label={copy.buttonColour}
              value={theme.buttons.colour}
              options={[
                { value: 'text' as const, label: copy.buttonColours.text },
                { value: 'brand' as const, label: copy.buttonColours.brand },
              ]}
              onChange={(colour) => onChange({ ...theme, buttons: { ...theme.buttons, colour } })}
            />
          </PopoverContent>
        </Popover>
      </SettingRow>
      {OTHER.map((role) => (
        <SwatchRow
          key={role}
          label={themeCopy.colours.roles[role]}
          value={scheme[role]}
          onChange={(hex) => setRole(role, hex)}
        />
      ))}
      {theme.blocks ? (
        <>
          <SwatchRow
            label={copy.blocksBase}
            value={theme.blocks.base}
            onChange={(base) => setBlocks({ base })}
          />
          <SwatchRow
            label={copy.blocksAccent}
            value={theme.blocks.accent}
            onChange={(accent) => setBlocks({ accent })}
          />
          <SwatchRow
            label={copy.blocksBorder}
            value={theme.blocks.border}
            onChange={(border) => setBlocks({ border })}
          />
        </>
      ) : null}
      {STATUS.map((key) => (
        <SwatchRow
          key={key}
          label={themeCopy.colours.status[key]}
          value={status[key]}
          onChange={(hex) => setStatus(key, hex)}
        />
      ))}
      <ContrastWarnings warnings={themeContrastWarnings(theme)} />
    </>
  )
}
