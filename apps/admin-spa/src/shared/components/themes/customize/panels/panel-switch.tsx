'use client'

import { Switch } from '@commerce/ui/shadcn/switch'
import { useId } from 'react'
import FieldFrame from '../field-frame'

type PanelSwitchProps = {
  label: string
  checked: boolean
  onChange: (checked: boolean) => void
}

/** An on/off row in a block's panel. */
export default function PanelSwitch({ label, checked, onChange }: PanelSwitchProps) {
  // Hooks
  const id = useId()

  return (
    <FieldFrame label={label} htmlFor={id} inline>
      <Switch id={id} checked={checked} onCheckedChange={onChange} />
    </FieldFrame>
  )
}
