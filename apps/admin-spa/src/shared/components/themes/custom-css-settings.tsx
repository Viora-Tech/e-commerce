'use client'

import type { Theme } from '@commerce/core/theme'
import { customizeContent } from '@/data/customize'
import { themesContent } from '@/data/themes'
import { useCopy } from '@/hooks/use-copy'
import CssCodeField from './customize/css-code-field'

type CustomCssSettingsProps = {
  theme: Theme
  onChange: (next: Theme) => void
}

/** Matches `customCss` in ThemeSchema. */
const MAX = 20_000

/** Theme settings → Custom CSS (native themes): added after the theme's CSS on every page. */
export default function CustomCssSettings({ theme, onChange }: CustomCssSettingsProps) {
  // Hooks
  const copy = useCopy(themesContent)
  const css = useCopy(customizeContent.css)

  // Render logic
  return (
    <div className="flex flex-col gap-2">
      <span className="text-body font-medium text-foreground">{copy.css.label}</span>
      <CssCodeField
        label={copy.css.label}
        value={theme.customCss}
        onChange={(customCss) => onChange({ ...theme, customCss })}
        max={MAX}
        draftKey="theme"
        nested={false}
        note={`${css.storeNote} ${copy.css.limit(theme.customCss.length, MAX)}`}
        placeholder={copy.css.placeholder}
      />
    </div>
  )
}
