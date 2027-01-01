'use client'

import { X } from '@commerce/ui/icons'
import { cn } from '@commerce/ui/lib/utils'
import { Input } from '@commerce/ui/shadcn/input'
import { Popover, PopoverContent, PopoverTrigger } from '@commerce/ui/shadcn/popover'
import { useState } from 'react'
import { customizeContent } from '@/data/customize'
import { useCopy } from '@/hooks/use-copy'
import { CHROME_FOCUS } from '@/lib/customize-chrome'
import { normaliseHex } from '@/lib/customize-colour'
import ColourPicker from './colour-picker'

type CustomizeColourFieldProps = {
  id?: string | undefined
  value: string | undefined
  onChange: (hex: string) => void
  readOnly?: boolean | undefined
}

/**
 * A block's colour override, with the same swatch and hex box as Theme settings → Colours; empty
 * means the theme's colour ("Default"), and the cross clears it back to that.
 */
export default function CustomizeColourField({
  id,
  value,
  onChange,
  readOnly,
}: CustomizeColourFieldProps) {
  // Hooks
  const copy = useCopy(customizeContent.colourField)
  const [draft, setDraft] = useState<string | null>(null)

  // Event handlers
  const handleText = (text: string) => {
    const hex = normaliseHex(text)
    if (hex !== null) {
      onChange(hex)
      setDraft(null)
      return
    }
    setDraft(text)
  }

  // Render logic
  const current = normaliseHex(value ?? '') ?? ''
  const invalid = draft !== null

  return (
    <div className="flex items-center gap-2">
      {/* The swatch opens the colour picker popover (frame 32). */}
      <Popover>
        <PopoverTrigger
          disabled={readOnly}
          aria-label={copy.pick}
          className={cn(
            'size-8 shrink-0 cursor-pointer rounded-md border border-border bg-clip-content p-0.5',
            // No colour yet: an empty dashed swatch, not a black one.
            !current && 'border-dashed opacity-60',
            CHROME_FOCUS,
          )}
          style={current ? { backgroundColor: current } : undefined}
        />
        <PopoverContent align="start" className="w-60 p-3">
          <ColourPicker value={current} onChange={onChange} />
        </PopoverContent>
      </Popover>
      <Input
        id={id}
        value={draft ?? current}
        placeholder={copy.default}
        onChange={(e) => handleText(e.target.value)}
        onBlur={() => setDraft(null)}
        readOnly={readOnly}
        aria-invalid={invalid || undefined}
        title={invalid ? copy.invalid : undefined}
        spellCheck={false}
        maxLength={7}
        className="h-8 min-w-0 flex-1 font-mono text-period uppercase placeholder:font-sans placeholder:normal-case"
      />
      {current && !readOnly ? (
        <button
          type="button"
          onClick={() => onChange('')}
          aria-label={copy.clear}
          title={copy.clear}
          className={cn(
            'flex size-8 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground',
            CHROME_FOCUS,
          )}
        >
          <X aria-hidden className="size-4" />
        </button>
      ) : null}
    </div>
  )
}
