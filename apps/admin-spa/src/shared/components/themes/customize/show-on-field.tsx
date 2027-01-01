'use client'

import type { TemplateSection } from '@commerce/core/theme'
import { Monitor, Smartphone } from '@commerce/ui/icons'
import { cn } from '@commerce/ui/lib/utils'
import { customizeContent } from '@/data/customize'
import { useCopy } from '@/hooks/use-copy'
import { type Screens, screensOf, withScreens } from '@/lib/customize-show-on'

type ShowOnFieldProps = {
  props: TemplateSection['props']
  /** The type's fields: some keep the choice in a setting of their own. */
  fields: Record<string, unknown> | undefined
  onChange: (props: TemplateSection['props']) => void
}

const SCREENS = [
  { key: 'computer', icon: Monitor },
  { key: 'phone', icon: Smartphone },
] as const

/**
 * The last row of every section's and block's settings (Figma "Editor sidebars · Shopify copy",
 * frame 87): "Show on", with Computer and Phone as two small buttons, both on at first. Both off
 * is the eye's Hide. The line below says what is missing.
 */
export default function ShowOnField({ props, fields, onChange }: ShowOnFieldProps) {
  // Hooks
  const copy = useCopy(customizeContent.showOn)

  // Event handlers
  const handleToggle = (key: keyof Screens) =>
    onChange(withScreens(props, fields, { ...screens, [key]: !screens[key] }))

  // Render logic
  const screens = screensOf(props, fields)
  const help =
    screens.computer && screens.phone
      ? null
      : screens.computer
        ? props.showOn === 'computer'
          ? copy.hiddenSmall
          : copy.hiddenPhone
        : screens.phone
          ? copy.hiddenComputer
          : copy.hidden

  return (
    <fieldset
      aria-label={copy.label}
      className="m-0 flex min-w-0 flex-col gap-1.5 border-0 border-t border-solid border-border p-0 pt-3.5"
    >
      <div className="flex items-center justify-between gap-3">
        <span aria-hidden className="text-caption font-normal text-foreground">
          {copy.label}
        </span>
        <span className="flex gap-2">
          {SCREENS.map(({ key, icon: Icon }) => (
            <button
              key={key}
              type="button"
              aria-pressed={screens[key]}
              onClick={() => handleToggle(key)}
              className={cn(
                'flex h-7 items-center gap-1.5 rounded-md border border-solid px-2 text-xs font-medium transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none motion-reduce:transition-none',
                screens[key]
                  ? 'border-foreground bg-foreground text-background'
                  : 'border-border bg-card text-muted-foreground hover:text-foreground',
              )}
            >
              <Icon aria-hidden weight="regular" className="size-3.5 shrink-0" />
              {copy[key]}
            </button>
          ))}
        </span>
      </div>
      {help ? (
        <p aria-live="polite" className="text-xs text-muted-foreground">
          {help}
        </p>
      ) : null}
    </fieldset>
  )
}
