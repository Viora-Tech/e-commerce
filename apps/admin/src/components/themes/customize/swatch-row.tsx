'use client'

import { useState } from 'react'
import { customizeContent } from '@/data/customize'
import { useCopy } from '@/hooks/use-copy'
import { toHex } from '@/lib/theme-quick-settings'
import SettingRow from './setting-row'

type SwatchRowProps = {
  label: string
  /** `#RRGGBB`. */
  value: string
  onChange: (hex: string) => void
}

/**
 * One colour of the editor's panels, Shopify's (Figma "Editor sidebars · Shopify copy", frame 3):
 * the name on the left, then one 2rem box holding a 1rem swatch, which opens the system colour
 * picker, and the colour's code, which can be typed or pasted over (kept only once it is a whole
 * colour).
 */
export default function SwatchRow({ label, value, onChange }: SwatchRowProps) {
  // Hooks
  const copy = useCopy(customizeContent.themePanel)
  const [draft, setDraft] = useState<string | null>(null)

  // Event handlers
  const handleText = (text: string) => {
    const hex = toHex(text)
    if (hex) {
      onChange(hex)
      setDraft(null)
      return
    }
    setDraft(text)
  }

  // Render logic
  return (
    <SettingRow label={label}>
      <span className="flex h-8 w-full min-w-0 items-center gap-2 rounded-lg border border-input bg-input-surface px-2 shadow-input focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/50">
        <label
          className="relative size-4 shrink-0 cursor-pointer overflow-hidden rounded-[0.25rem] border border-border"
          style={{ backgroundColor: value }}
        >
          <input
            type="color"
            value={value.toLowerCase()}
            onChange={(e) => onChange(e.target.value.toUpperCase())}
            aria-label={copy.pickOf(label)}
            className="absolute inset-0 size-full cursor-pointer opacity-0"
          />
        </label>
        <input
          value={draft ?? value}
          onChange={(e) => handleText(e.target.value)}
          onBlur={() => setDraft(null)}
          aria-label={copy.hexOf(label)}
          aria-invalid={draft !== null || undefined}
          spellCheck={false}
          maxLength={7}
          className="h-full min-w-0 flex-1 bg-transparent text-caption text-foreground uppercase tabular-nums outline-none aria-invalid:text-danger"
        />
      </span>
    </SettingRow>
  )
}
