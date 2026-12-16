import type { ReactNode } from 'react'

export type PanelFields = Partial<Record<string, ReactNode>>

type PanelFieldProps = { fields: PanelFields; name: string }

/** One of the block's own fields in its panel, where a click on the canvas can find it. */
export default function PanelField({ fields, name }: PanelFieldProps) {
  // Early returns
  if (fields[name] == null) return null

  // Render logic
  return (
    <div className="contents" data-inspector-field={name}>
      {fields[name]}
    </div>
  )
}
