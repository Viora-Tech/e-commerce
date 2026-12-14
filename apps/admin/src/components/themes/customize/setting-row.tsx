'use client'

import type { ReactNode } from 'react'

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
 * frames 2 to 4): the name in a 6.5rem column on the left, the control filling the rest, the help
 * under both.
 */
export default function SettingRow({ label, htmlFor, help, children }: SettingRowProps) {
  // Render logic
  return (
    <div className="flex flex-col gap-1">
      <div className="grid min-h-8 grid-cols-[6.5rem_minmax(0,1fr)] items-center gap-3">
        {htmlFor ? (
          <label htmlFor={htmlFor} className="text-caption leading-[1.1875rem] text-foreground">
            {label}
          </label>
        ) : (
          <span className="text-caption leading-[1.1875rem] text-foreground">{label}</span>
        )}
        <div className="flex min-w-0 items-center *:min-w-0 *:flex-1">{children}</div>
      </div>
      {help ? <p className="text-xs leading-4 text-muted-foreground">{help}</p> : null}
    </div>
  )
}
