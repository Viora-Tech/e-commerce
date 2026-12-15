'use client'

import { cn } from '@commerce/ui/lib/utils'
import { useId } from 'react'
import { customizeContent } from '@/data/customize'
import { useCopy } from '@/hooks/use-copy'
import { CHROME_FOCUS } from '@/lib/customize-chrome'
import { useSchemeEdit } from '@/lib/customize-panel'
import { useThemePreview } from '@/lib/customize-theme-context'

type SchemeChipsProps = {
  label: string
  options: { label: string; value: string }[]
  value: string
  onChange: (value: string) => void
}

/**
 * A section's colour scheme as the same "Aa" tiles as Theme settings (Figma "Editor sidebars ·
 * Shopify copy", frame 8): the label on the left, three tiles a row painted in each scheme's
 * colours, the chosen one ringed, and "Edit scheme" under them, which opens the chosen scheme
 * in Theme settings.
 */
export default function SchemeChips({ label, options, value, onChange }: SchemeChipsProps) {
  // Hooks
  const id = useId()
  const theme = useThemePreview()
  const copy = useCopy(customizeContent.themePanel)
  const edit = useSchemeEdit()

  // Render logic
  const editable = theme?.schemes.some((s) => s.id === value) ?? false

  return (
    <div className="grid grid-cols-[7rem_minmax(0,1fr)] items-start gap-3">
      <span
        id={id}
        className="pt-1.5 text-caption leading-[1.1875rem] whitespace-nowrap text-foreground"
      >
        {label}
      </span>
      <div className="flex min-w-0 flex-col items-start gap-2">
        <div role="radiogroup" aria-labelledby={id} className="grid w-full grid-cols-3 gap-1.5">
          {options.map((o) => {
            const scheme = theme?.schemes.find((s) => s.id === o.value)
            const checked = o.value === value
            return (
              // biome-ignore lint/a11y/useSemanticElements: a painted tile in a radio group; a native radio input cannot carry this look.
              <button
                key={o.value}
                type="button"
                role="radio"
                aria-checked={checked}
                aria-label={scheme?.name ?? o.label}
                title={scheme?.name ?? o.label}
                onClick={() => onChange(o.value)}
                className={cn(
                  'flex h-9 min-w-0 flex-col items-center justify-center gap-0.5 rounded-md border',
                  checked ? 'border-foreground ring-1 ring-foreground' : 'border-border',
                  CHROME_FOCUS,
                )}
                style={
                  scheme ? { backgroundColor: scheme.background, color: scheme.text } : undefined
                }
              >
                <span className="text-xs leading-3.5">Aa</span>
                {scheme ? (
                  <span aria-hidden className="flex items-center gap-0.5">
                    <span
                      className="h-1 w-2.5 rounded-full"
                      style={{ backgroundColor: scheme.button }}
                    />
                    <span
                      className="h-1 w-2.5 rounded-full border"
                      style={{ borderColor: scheme.text }}
                    />
                  </span>
                ) : null}
              </button>
            )
          })}
        </div>
        {editable ? (
          <button
            type="button"
            onClick={() => edit.open(value)}
            className={cn(
              'rounded-sm text-xs leading-4 text-foreground underline underline-offset-2 hover:no-underline',
              CHROME_FOCUS,
            )}
          >
            {copy.editScheme}
          </button>
        ) : null}
      </div>
    </div>
  )
}
