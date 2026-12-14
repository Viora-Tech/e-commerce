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
 * The theme's colour schemes as Shopify's tiles (Figma "Editor sidebars · Shopify copy", frame 3):
 * three a row, all one size, each painted in its background with "Aa" in its text colour and two
 * small pills for its buttons, the name under it. Picking one sets the scheme the light (or dark)
 * pages use; the chosen tile carries a 2px ring, and a tile's tooltip says which pages use it.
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
      <p className="text-xs leading-4 text-muted-foreground">
        {copy.schemesHelp(copy.schemeModes[mode])}
      </p>
      <div
        role="radiogroup"
        aria-label={copy.colourSchemes}
        className="grid grid-cols-3 gap-x-2 gap-y-3"
      >
        {theme.schemes.map((scheme) => {
          const checked = scheme.id === current
          const usedFor = [
            scheme.id === theme.lightScheme ? copy.schemeIn.light : null,
            theme.darkMode.enabled && scheme.id === theme.darkScheme ? copy.schemeIn.dark : null,
          ].filter(Boolean)
          return (
            // biome-ignore lint/a11y/useSemanticElements: a painted tile in a radio group; a native radio input cannot carry this look.
            <button
              key={scheme.id}
              type="button"
              role="radio"
              aria-checked={checked}
              aria-label={copy.pickScheme(scheme.name)}
              title={usedFor.length ? usedFor.join(' · ') : undefined}
              onClick={() => handlePick(scheme.id)}
              className={cn(
                'group/tile flex min-w-0 flex-col items-center gap-1.5 rounded-lg',
                CHROME_FOCUS,
              )}
            >
              <span
                className={cn(
                  'flex h-[2.875rem] w-full flex-col items-center justify-center gap-1 rounded-lg border transition-shadow',
                  checked
                    ? 'border-foreground ring-1 ring-foreground'
                    : 'border-border group-hover/tile:border-border-strong',
                )}
                style={{ backgroundColor: scheme.background, color: scheme.text }}
              >
                <span className="text-sm leading-4">Aa</span>
                <span aria-hidden className="flex items-center gap-0.5">
                  <span
                    className="h-1.5 w-3.5 rounded-full"
                    style={{ backgroundColor: scheme.button }}
                  />
                  <span
                    className="h-1.5 w-3.5 rounded-full border"
                    style={{ borderColor: scheme.text }}
                  />
                </span>
              </span>
              <span className="w-full truncate text-center text-xs leading-4 text-muted-foreground">
                {scheme.name}
              </span>
            </button>
          )
        })}
      </div>
    </div>
  )
}
