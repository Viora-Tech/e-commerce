'use client'

import { useSelectedBlock } from '@/lib/selected-block'
import ShowOnField from '../customize/show-on-field'

/** The panel's last row, as in the Puck editor: show the open block on computer, phone or both. */
export default function OwnShowOn() {
  // Hooks
  const { selected, props, components, patch } = useSelectedBlock()

  // Early returns
  if (!selected) return null

  // Render logic
  return (
    <ShowOnField
      props={props as { id: string } & Record<string, unknown>}
      fields={components[selected.type]?.fields}
      onChange={patch}
    />
  )
}
