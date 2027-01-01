'use client'

import { blockPanelsContent } from '@/data/customize-block-panels'
import { useCopy } from '@/hooks/use-copy'
import PanelField, { type PanelFields } from './panel-field'

type SignupPanelProps = { fields: PanelFields }

/** Email signup (frame 100): the box's and the button's words, and what shows after. */
export default function SignupPanel({ fields }: SignupPanelProps) {
  // Hooks
  const copy = useCopy(blockPanelsContent.signup)

  return (
    <>
      <PanelField fields={fields} name="placeholder" />
      <PanelField fields={fields} name="button" />
      <PanelField fields={fields} name="buttonLook" />
      <PanelField fields={fields} name="success" />
      <p className="text-xs leading-4 text-muted-foreground">{copy.where}</p>
    </>
  )
}
