'use client'

import { Switch } from '@commerce/ui/shadcn/switch'
import { useId } from 'react'
import { customizeContent } from '@/data/customize'
import { useCopy } from '@/hooks/use-copy'
import { type CardOption, cardOptions, withCardOption } from '@/lib/customize-card-options'
import { useSelectedBlock } from '@/lib/selected-block'
import FieldFrame from './field-frame'

/**
 * A product grid's Card group (Figma frame 59): show the brand, the rating and the second picture
 * on hover. The grid repeats one card for every product, so each switch changes that card's own
 * block and every product follows.
 */
export default function ProductCardOptions() {
  // Hooks
  const copy = useCopy(customizeContent.inspector)
  const id = useId()
  const { selected, replaceSelected } = useSelectedBlock()

  // Event handlers
  const handleChange = (option: CardOption, on: boolean) => {
    if (!selected) return
    const content = withCardOption(selected.props.content, option, on)
    replaceSelected({ ...selected, props: { ...selected.props, content } })
  }

  // Render logic
  const options = cardOptions((selected?.props ?? {}) as Record<string, unknown>)
  const rows: [CardOption, string][] = [
    ['brand', copy.showBrand],
    ['rating', copy.showRating],
    ['secondPicture', copy.secondPicture],
  ]

  return (
    <>
      {rows.map(([option, label]) => {
        const on = options?.[option] ?? null
        // A card without that block has nothing to switch.
        return on === null ? null : (
          <FieldFrame key={option} label={label} htmlFor={`${id}-${option}`} inline>
            <Switch
              id={`${id}-${option}`}
              checked={on}
              onCheckedChange={(next) => handleChange(option, next)}
            />
          </FieldFrame>
        )
      })}
    </>
  )
}
