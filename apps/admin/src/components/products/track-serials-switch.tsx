'use client'

import SwitchRow from '@/components/fields/switch-row'
import { trackSerialsContent } from '@/data/serials-flows'
import { useCopy } from '@/hooks/use-copy'

type TrackSerialsSwitchProps = { checked: boolean; onChange: (on: boolean) => void }

/** "Track serial numbers" for the whole product, off by default. */
export default function TrackSerialsSwitch({ checked, onChange }: TrackSerialsSwitchProps) {
  // Hooks
  const copy = useCopy(trackSerialsContent)

  // Render logic
  return (
    <SwitchRow
      id="product-track-serials"
      label={copy.label}
      description={copy.help}
      checked={checked}
      onChange={onChange}
    />
  )
}
