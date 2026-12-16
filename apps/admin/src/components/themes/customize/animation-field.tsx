'use client'

import { Play } from '@commerce/ui/icons'
import { cn } from '@commerce/ui/lib/utils'
import { Button } from '@commerce/ui/shadcn/button'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@commerce/ui/shadcn/select'
import { useId } from 'react'
import { customizeContent } from '@/data/customize'
import { useCopy } from '@/hooks/use-copy'
import { requestPlayAnimation } from '@/lib/customize-canvas-events'
import { FIELD_CONTROL } from '@/lib/customize-field-styles'
import { useCustomizePuck } from '@/lib/customize-puck'
import { useThemePreview } from '@/lib/customize-theme-context'
import FieldFrame from './field-frame'

type AnimationFieldProps = {
  options: { label: string; value: string }[]
  value: string
  onChange: (value: string) => void
}

/**
 * A section's entrance animation (Figma "Editor sidebars · Shopify copy", frame 49): the effect
 * as a select, and Preview beside it, which plays it on the section in the canvas. The canvas
 * keeps still under reduced motion, as the store does. With the theme's own switch off (Theme
 * settings › Layout) the help says so and there is nothing to preview.
 */
export default function AnimationField({ options, value, onChange }: AnimationFieldProps) {
  // Hooks
  const copy = useCopy(customizeContent.settingsControls)
  const id = useId()
  const theme = useThemePreview()
  const blockId = useCustomizePuck((s) => {
    const selected = s.selectedItem?.props?.id
    return typeof selected === 'string' ? selected : null
  })

  // Event handlers
  const handleChange = (next: unknown) => {
    if (typeof next === 'string') onChange(next)
  }
  const handlePreview = () => {
    if (blockId) requestPlayAnimation({ blockId, animation: value })
  }

  // Render logic
  const items = Object.fromEntries(options.map((o) => [o.value, o.label]))
  const themeOff = theme?.layout.animations === false

  return (
    <FieldFrame label={copy.animation} htmlFor={id}>
      <div className="flex flex-col gap-1.5">
        <div className="flex items-center gap-2">
          <Select items={items} value={value} onValueChange={handleChange}>
            <SelectTrigger id={id} className={cn(FIELD_CONTROL, 'min-w-0 flex-1')}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {options.map((o) => (
                <SelectItem key={o.value} value={o.value}>
                  {o.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button
            type="button"
            variant="outline"
            onClick={handlePreview}
            disabled={value === 'none' || themeOff || !blockId}
            className="shrink-0"
          >
            <Play aria-hidden />
            {copy.animationPreview}
          </Button>
        </div>
        <p className="text-xs leading-4 text-muted-foreground">
          {themeOff ? copy.animationOff : copy.animationHelp}
        </p>
      </div>
    </FieldFrame>
  )
}
