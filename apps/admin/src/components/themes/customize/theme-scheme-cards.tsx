'use client'

import type { Theme } from '@commerce/core/theme'
import { cn } from '@commerce/ui/lib/utils'
import { customizeContent } from '@/data/customize'
import { useCopy } from '@/hooks/use-copy'
import { CHROME_FOCUS } from '@/lib/customize-chrome'

type ThemeSchemeCardsProps = {
  theme: Theme
  /** Which pages the pick is for: light pages set `lightScheme`, dark pages `darkScheme`. */
  mode: 'light' | 'dark'
  onChange: (next: Theme) => void
}

/**
 * The theme's colour schemes as swatch cards (Figma 1233:312): each card painted in its own
 * background with its text and button colours, named as the theme names it. Picking one sets
 * the scheme the light (or dark) pages use; the cards say which they are now.
 */
export default function ThemeSchemeCards({ theme, mode, onChange }: ThemeSchemeCardsProps) {
  // Hooks
  const copy = useCopy(customizeContent.themePanel)

  // Event handlers
  const handlePick = (id: string) =>
    onChange(mode === 'dark' ? { ...theme, darkScheme: id } : { ...theme, lightScheme: id })

  // Render logic
  const current = mode === 'dark' ? theme.darkScheme : theme.lightScheme

  return (
    <div className="flex flex-col gap-2">
      <p className="text-xs leading-[1.0625rem] text-muted-foreground">
        {copy.schemesHelp(copy.schemeModes[mode])}
      </p>
      <div role="radiogroup" aria-label={copy.colourSchemes} className="grid grid-cols-2 gap-2">
        {theme.schemes.map((scheme) => {
          const checked = scheme.id === current
          const usedFor = [
            scheme.id === theme.lightScheme ? copy.schemeIn.light : null,
            theme.darkMode.enabled && scheme.id === theme.darkScheme ? copy.schemeIn.dark : null,
          ].filter(Boolean)
          return (
            // biome-ignore lint/a11y/useSemanticElements: a painted card in a radio group; a native radio input cannot carry this look.
            <button
              key={scheme.id}
              type="button"
              role="radio"
              aria-checked={checked}
              aria-label={copy.pickScheme(scheme.name)}
              onClick={() => handlePick(scheme.id)}
              className={cn(
                'flex flex-col gap-2 rounded-lg border p-2.5 text-left transition-shadow',
                checked ? 'border-primary ring-2 ring-primary/30' : 'border-border',
                CHROME_FOCUS,
              )}
              style={{ backgroundColor: scheme.background, color: scheme.text }}
            >
              <span className="flex items-center gap-1">
                <span className="text-sm leading-5 font-semibold">Aa</span>
                <span className="flex-1" />
                <span
                  aria-hidden
                  className="h-2.5 w-5 rounded-full"
                  style={{ backgroundColor: scheme.button }}
                />
                <span
                  aria-hidden
                  className="size-2.5 rounded-full"
                  style={{ backgroundColor: scheme.accent }}
                />
              </span>
              <span className="truncate text-xs leading-4 font-medium">{scheme.name}</span>
              {usedFor.length ? (
                <span className="truncate text-[0.6875rem] leading-4 opacity-70">
                  {usedFor.join(' · ')}
                </span>
              ) : null}
            </button>
          )
        })}
      </div>
    </div>
  )
}
