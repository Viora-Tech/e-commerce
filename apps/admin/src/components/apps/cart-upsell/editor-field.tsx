import { Label } from '@commerce/ui/shadcn/label'
import type { ReactNode } from 'react'
import HelpTip from './help-tip'

type EditorFieldProps = {
  id: string
  label: string
  /** Shown in an (i) tooltip beside the label, so the settings column stays short. */
  help?: string | undefined
  children: ReactNode
}

/** One labelled control in the editor's settings column, its help behind an (i) beside the label. */
export default function EditorField({ id, label, help, children }: EditorFieldProps) {
  // Render logic
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center gap-1.5">
        <Label htmlFor={id} className="text-body">
          {label}
        </Label>
        {help ? <HelpTip help={help} label={label} /> : null}
      </div>
      {children}
    </div>
  )
}
