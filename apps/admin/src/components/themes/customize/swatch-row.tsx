'use client'

import { Popover, PopoverContent, PopoverTrigger } from '@commerce/ui/shadcn/popover'
import { useState } from 'react'
import { customizeContent } from '@/data/customize'
import { useCopy } from '@/hooks/use-copy'
import { toHex } from '@/lib/theme-quick-settings'
import ColourPicker from './colour-picker'
import SettingRow from './setting-row'

type SwatchRowProps = {
  label: string
  /** `#RRGGBB`, or empty while no colour is chosen. */
  value: string
  /** Said in the empty box. */
  placeholder?: string | undefined
  onChange: (hex: string) => void
}

/**
 * One colour of the editor's panels, Shopify's (Figma "Editor sidebars · Shopify copy", frame 3):
 * the name on the left, then one 2rem box holding a 1rem swatch, which opens the colour picker
 * popover (frame 32: square, hue, code, theme colours), and the colour's code, which can be typed or pasted over (kept only once it is a whole
 * colour).
 */
export default function SwatchRow({ label, value, placeholder, onChange }: SwatchRowProps) {
  // Hooks
  const copy = useCopy(customizeContent.themePanel)
  const [draft, setDraft] = useState<string | null>(null)

  // Event handlers
  const handleText = (text: string) => {
    // A three-letter code waits for blur: it may be the start of a six-letter one.
    const hex = text.replace('#', '').trim().length === 6 ? toHex(text) : null
    if (hex) {
      onChange(hex)
      setDraft(null)
      return
    }
    setDraft(text)
  }
  const handleBlur = () => {
    const hex = draft === null ? null : toHex(draft)
    if (hex) onChange(hex)
    setDraft(null)
  }

  // Render logic
  return (
    <SettingRow label={label}>
      <span className="flex h-8 w-full min-w-0 items-center gap-2 rounded-lg border border-input bg-input-surface px-2 shadow-input focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/50">
        <Popover>
          <PopoverTrigger
            aria-label={copy.pickOf(label)}
            className="size-4 shrink-0 cursor-pointer rounded-[0.25rem] border border-border outline-none focus-visible:ring-2 focus-visible:ring-ring"
            style={value ? { backgroundColor: value } : undefined}
          />
          <PopoverContent align="start" className="w-60 p-3">
            <ColourPicker value={value} onChange={onChange} />
          </PopoverContent>
        </Popover>
        <input
          value={draft ?? value}
          onChange={(e) => handleText(e.target.value)}
          onBlur={handleBlur}
          aria-label={copy.hexOf(label)}
          aria-invalid={draft !== null || undefined}
          spellCheck={false}
          maxLength={7}
          placeholder={placeholder}
          className="h-full min-w-0 flex-1 bg-transparent text-caption text-foreground uppercase tabular-nums outline-none placeholder:text-muted-foreground placeholder:normal-case aria-invalid:text-danger"
        />
      </span>
    </SettingRow>
  )
}
