'use client'

import { cn } from '@commerce/ui/lib/utils'
import { Input } from '@commerce/ui/shadcn/input'
import { useId, useState } from 'react'
import { cartUpsellSettingsContent } from '@/data/cart-upsell-settings'
import { useCopy } from '@/hooks/use-copy'

type ColourRowProps = {
  label: string
  /** The colour now (`#rrggbb`). */
  value: string
  /** The theme's colour for this row, shown when the merchant's differs. */
  themeValue: string
  /** Leave out for a read-only row (Use theme colours on). */
  onChange?: ((hex: string) => void) | undefined
}

const HEX = /^#[0-9a-fA-F]{6}$/

/** "1e3a8a" and "#1E3A8A" both become "#1e3a8a"; anything else is not a colour yet. */
function normaliseHex(text: string): string | null {
  const t = text.trim()
  const withHash = t.startsWith('#') ? t : `#${t}`
  return HEX.test(withHash) ? withHash.toLowerCase() : null
}

const SWATCH = 'shrink-0 rounded-md border border-line'

/**
 * One drawer colour: read-only (a small swatch, the name and the theme's hex) or editable (a
 * big swatch that opens the system picker, the name, whether it differs from the theme, and a
 * hex box that takes typed or pasted colours).
 */
export default function ColourRow({ label, value, themeValue, onChange }: ColourRowProps) {
  // Hooks
  const { colours: copy } = useCopy(cartUpsellSettingsContent)
  const id = useId()
  const [draft, setDraft] = useState<string | null>(null)

  // Event handlers
  const handleText = (text: string) => {
    const hex = normaliseHex(text)
    if (hex && onChange) {
      onChange(hex)
      setDraft(null)
      return
    }
    setDraft(text)
  }

  // Early returns
  if (!onChange) {
    return (
      <div className="flex items-center gap-3 px-4 py-3">
        <span aria-hidden className={cn(SWATCH, 'size-5')} style={{ background: value }} />
        <span className="min-w-0 flex-1 text-body">{label}</span>
        <span className="font-mono text-caption text-muted-foreground uppercase">{value}</span>
      </div>
    )
  }

  // Render logic
  const changed = value.toLowerCase() !== themeValue.toLowerCase()
  const invalid = draft !== null
  return (
    <div className="flex items-center gap-3 px-4 py-3">
      <input
        type="color"
        value={value.toLowerCase()}
        onChange={(e) => onChange(e.target.value.toLowerCase())}
        aria-label={copy.pick(label)}
        className={cn(SWATCH, 'size-8 cursor-pointer bg-transparent p-0')}
      />
      <div className="flex min-w-0 flex-1 flex-col">
        <label htmlFor={id} className="text-body">
          {label}
        </label>
        <span className={cn('text-caption', changed ? 'text-info' : 'text-muted-foreground')}>
          {changed ? copy.changed(themeValue.toUpperCase()) : copy.fromTheme}
        </span>
      </div>
      <div className="relative">
        <span
          aria-hidden
          className={cn(SWATCH, 'absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2')}
          style={{ background: value }}
        />
        <Input
          id={id}
          value={draft ?? value.toUpperCase()}
          onChange={(e) => handleText(e.target.value)}
          onBlur={() => setDraft(null)}
          aria-invalid={invalid || undefined}
          title={invalid ? copy.hexInvalid : undefined}
          spellCheck={false}
          maxLength={7}
          className="h-9 w-[8rem] pl-8 font-mono text-caption uppercase"
        />
      </div>
    </div>
  )
}
