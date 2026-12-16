'use client'

import { Switch } from '@commerce/ui/shadcn/switch'
import { useId } from 'react'
import { customizeContent } from '@/data/customize'
import { useCopy } from '@/hooks/use-copy'
import { type CardOption, cardOptions, withCardOption } from '@/lib/customize-card-options'
import type { CustomizeDoc } from '@/lib/customize-doc'
import { useCustomizePuck } from '@/lib/customize-puck'
import { locateBlock } from '@/lib/customize-slots'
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
  const selected = useCustomizePuck((s) => s.selectedItem)
  const data = useCustomizePuck((s) => s.appState.data as unknown as CustomizeDoc)
  const dispatch = useCustomizePuck((s) => s.dispatch)

  // Event handlers
  const handleChange = (option: CardOption, on: boolean) => {
    const at = selected ? locateBlock(data, String(selected.props.id)) : null
    if (!selected || !at) return
    const content = withCardOption(selected.props.content, option, on)
    dispatch({
      type: 'replace',
      destinationIndex: at.index,
      destinationZone: at.zone,
      data: { ...selected, props: { ...selected.props, content } },
    })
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
