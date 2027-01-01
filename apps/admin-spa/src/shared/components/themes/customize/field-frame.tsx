'use client'

import { cn } from '@commerce/ui/lib/utils'
import type { ReactNode } from 'react'
import { FieldLabelAction, useFieldLabelAction } from '@/lib/field-label-action'
import { useLabelBeside } from '@/lib/label-group'

type FieldFrameProps = {
  label: string
  /** Label and control on one row, for small controls (a switch, a short number). */
  inline?: boolean
  /**
   * Shopify's compact row (Figma "Editor sidebars · Shopify copy", frames 7 to 9): the label on
   * one line in a 7rem column on the left, the control filling the rest (a select, segmented
   * buttons, a slider, a colour). A label too long for the column goes above, as text fields
   * always do, and so do the labels of the rows it belongs with (`LabelGroup`).
   */
  compact?: boolean | undefined
  htmlFor?: string | undefined
  children: ReactNode
}

const LABEL = 'min-w-0 text-caption leading-[1.1875rem] font-normal text-foreground wrap-normal'

/**
 * The label + control every field-type override in Customize's right panel
 * shares. Puck's own `fieldLabel` is suppressed (`fieldLabel: () => <></>`)
 * so every field is labelled here, once, in the inspector's label style
 * (Figma "Input" 269:4131): 0.8125rem regular, sentence case, 0.375rem above the control.
 * A long label wraps instead of being cut. A small button that belongs to the label (the
 * "Connect dynamic source" button, `FieldLabelAction`) sits beside it, never over it; in a
 * compact row it sits at the row's far end, after the control, as Shopify places it, so it
 * never takes room from the label column.
 */
export default function FieldFrame({ label, inline, compact, htmlFor, children }: FieldFrameProps) {
  // Hooks
  const action = useFieldLabelAction()
  const beside = useLabelBeside(label)

  // Render logic
  // A label too long for the column goes above its control, never broken mid-word.
  const row = compact && beside
  const text = htmlFor ? (
    <label htmlFor={htmlFor} className={cn(LABEL, 'flex-1')}>
      {label}
    </label>
  ) : (
    <span className={cn(LABEL, 'flex-1')}>{label}</span>
  )
  const button = action ? <span className="-my-0.5 shrink-0">{action}</span> : null
  // The action is for this field's label only, not for any field drawn inside it.
  const control = <FieldLabelAction value={null}>{children}</FieldLabelAction>

  if (row) {
    return (
      <div
        className={cn(
          'grid min-h-8 min-w-0 items-center gap-3 whitespace-nowrap',
          action ? 'grid-cols-[7rem_minmax(0,1fr)_auto]' : 'grid-cols-[7rem_minmax(0,1fr)]',
        )}
      >
        {text}
        <div className="min-w-0 whitespace-normal">{control}</div>
        {button}
      </div>
    )
  }
  return (
    <div
      className={cn(
        'min-w-0',
        inline ? 'flex min-h-8 items-center justify-between gap-3' : 'flex flex-col gap-1.5',
      )}
    >
      {button ? (
        <div className="flex min-w-0 flex-1 items-start gap-1">
          {text}
          {button}
        </div>
      ) : (
        text
      )}
      {control}
    </div>
  )
}
