'use client'

import type { Theme } from '@commerce/core/theme'
import { cn } from '@commerce/ui/lib/utils'
import { customizeContent } from '@/data/customize'
import { useCopy } from '@/hooks/use-copy'
import { CHROME_FOCUS } from '@/lib/customize-chrome'
import { useSchemeEdit } from '@/lib/customize-panel'

type ThemeSchemeCardsProps = {
  theme: Theme
  /** Which pages the pick is for: light pages set `lightScheme`, dark pages `darkScheme`. */
  mode: 'light' | 'dark'
}

/**
 * The theme's colour schemes as Shopify's tiles (Figma "Editor sidebars · Shopify copy", frames 3
 * and 6): three a row, all one size, each painted in its background with "Aa" in its text colour
 * and two small pills for its buttons, the name under it. A click opens the scheme in the right
 * panel to edit (its ⋯ sets which pages use it); the ring marks the open one, else the one this
 * mode's pages use, and a tile's tooltip says which pages use it.
 */
export default function ThemeSchemeCards({ theme, mode }: ThemeSchemeCardsProps) {
  // Hooks
  const copy = useCopy(customizeContent.themePanel)
  const edit = useSchemeEdit()

  // Render logic
  // The ring marks the scheme open in the right panel, else the one this mode's pages use.
  const current = edit.editing ?? (mode === 'dark' ? theme.darkScheme : theme.lightScheme)

  return (
    <div className="flex flex-col gap-2">
      <p className="text-xs leading-4 text-muted-foreground">{copy.schemeTilesHelp}</p>
      <div className="grid grid-cols-3 gap-x-2 gap-y-3">
        {theme.schemes.map((scheme) => {
          const checked = scheme.id === current
          const usedFor = [
            scheme.id === theme.lightScheme ? copy.schemeIn.light : null,
            theme.darkMode.enabled && scheme.id === theme.darkScheme ? copy.schemeIn.dark : null,
          ].filter(Boolean)
          return (
            <button
              key={scheme.id}
              type="button"
              aria-current={checked ? 'true' : undefined}
              aria-label={copy.editSchemeOf(scheme.name)}
              title={usedFor.length ? usedFor.join(' · ') : undefined}
              onClick={() => edit.open(scheme.id)}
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
