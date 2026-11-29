import { Label } from '@commerce/ui/shadcn/label'
import type { ReactNode } from 'react'

type EditorFieldProps = {
  id: string
  label: string
  help?: string | undefined
  children: ReactNode
}

/** One labelled control in the editor's settings column, with its help line under it. */
export default function EditorField({ id, label, help, children }: EditorFieldProps) {
  // Render logic
  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={id} className="text-body">
        {label}
      </Label>
      {children}
      {help ? <p className="text-caption text-muted-foreground">{help}</p> : null}
    </div>
  )
}
