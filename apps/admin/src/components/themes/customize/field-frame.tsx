'use client'

import { cn } from '@commerce/ui/lib/utils'
import type { ReactNode } from 'react'
import { FieldLabelAction, useFieldLabelAction } from '@/lib/field-label-action'

type FieldFrameProps = {
  label: string
  /** Label and control on one row, for small controls (a switch, a short number). */
  inline?: boolean
  /**
   * Shopify's compact row (Figma "Editor sidebars · Shopify copy", frames 7 to 9): the label in a
   * 6rem column on the left, the control filling the rest (a select, segmented buttons, a slider,
   * a colour). Text fields keep the label above.
   */
  compact?: boolean | undefined
  htmlFor?: string | undefined
  children: ReactNode
}

const LABEL = 'min-w-0 text-caption leading-[1.1875rem] font-normal text-foreground wrap-break-word'

/**
 * The label + control every field-type override in Customize's right panel
 * shares. Puck's own `fieldLabel` is suppressed (`fieldLabel: () => <></>`)
 * so every field is labelled here, once, in the inspector's label style
 * (Figma "Input" 269:4131): 0.8125rem regular, sentence case, 0.375rem above the control.
 * A long label wraps instead of being cut. A small button that belongs to the label (the
 * "Connect dynamic source" button, `FieldLabelAction`) sits beside it, never over it.
 */
export default function FieldFrame({ label, inline, compact, htmlFor, children }: FieldFrameProps) {
  // Hooks
  const action = useFieldLabelAction()

  // Render logic
  const text = htmlFor ? (
    <label htmlFor={htmlFor} className={cn(LABEL, 'flex-1')}>
      {label}
    </label>
  ) : (
    <span className={cn(LABEL, 'flex-1')}>{label}</span>
  )
  return (
    <div
      className={cn(
        'min-w-0',
        compact
          ? 'grid min-h-8 grid-cols-[6rem_minmax(0,1fr)] items-center gap-3'
          : inline
            ? 'flex min-h-8 items-center justify-between gap-3'
            : 'flex flex-col gap-1.5',
      )}
    >
      {action ? (
        <div className="flex min-w-0 flex-1 items-start gap-1">
          {text}
          <span className="-my-0.5 shrink-0">{action}</span>
        </div>
      ) : (
        text
      )}
      {/* The action is for this field's label only, not for any field drawn inside it. */}
      <FieldLabelAction value={null}>
        {compact ? <div className="min-w-0">{children}</div> : children}
      </FieldLabelAction>
    </div>
  )
}
