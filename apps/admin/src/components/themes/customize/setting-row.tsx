'use client'

import type { ReactNode } from 'react'
import { labelFitsRow } from '@/lib/customize-segments'

const LABEL = 'min-w-0 text-caption leading-[1.1875rem] whitespace-nowrap text-foreground'

type SettingRowProps = {
  label: ReactNode
  /** The control's id, so a click on the label focuses it. Left out, the label is plain text. */
  htmlFor?: string | undefined
  /** A short line under the row, 0.75rem muted. */
  help?: ReactNode
  children: ReactNode
}

/**
 * One compact setting of the editor's panels, Shopify's (Figma "Editor sidebars · Shopify copy",
 * frames 2 to 4): the name on one line in a 7rem column on the left, the control filling the
 * rest, the help under both. A name too long for the column goes above its control.
 */
export default function SettingRow({ label, htmlFor, help, children }: SettingRowProps) {
  // Render logic
  // A label too long for the column goes above its control, never broken mid-word.
  const row = typeof label !== 'string' || labelFitsRow(label)
  const text = htmlFor ? (
    <label htmlFor={htmlFor} className={LABEL}>
      {label}
    </label>
  ) : (
    <span className={LABEL}>{label}</span>
  )

  return (
    <div className="flex flex-col gap-1">
      <div
        className={
          row
            ? 'grid min-h-8 grid-cols-[7rem_minmax(0,1fr)] items-center gap-3'
            : 'flex flex-col gap-1.5'
        }
      >
        {text}
        <div className="flex min-w-0 items-center *:min-w-0 *:flex-1">{children}</div>
      </div>
      {help ? <p className="text-xs leading-4 text-muted-foreground">{help}</p> : null}
    </div>
  )
}
