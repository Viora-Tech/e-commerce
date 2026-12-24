'use client'

import type { Field } from '@puckeditor/core'
import { useContext, useEffect, useRef, useState } from 'react'
import { SubFieldContext } from '@/lib/own-editor/sub-field'

type StableAutoFieldProps = {
  field: Field
  value: unknown
  readOnly?: boolean | undefined
  onChange: (value: unknown) => void
}

/**
 * The editor's sub-field renderer (Puck's `AutoField`, or the own editor's registry) for a sub-field (an array card's field, an object's sub-field), with
 * an `onChange` that keeps one identity for the field's life and always calls the latest prop.
 * Puck's rich text editor re-sends its last edit from an effect whenever `onChange` changes
 * (`useSyncedEditor`), so the new arrow a list hands each render made every edit re-send,
 * re-render and re-send again: React error #185 after typing in an accordion body.
 */
export default function StableAutoField({
  field,
  value,
  readOnly,
  onChange,
}: StableAutoFieldProps) {
  // Hooks
  // The editor around it says who draws a sub-field: Puck's AutoField (`CustomizeContexts`), or
  // the own editor's field registry. None: nothing is drawn.
  const Render = useContext(SubFieldContext)
  const [handleChange] = useState(() => (next: unknown) => latest.current(next))
  const latest = useRef(onChange)
  useEffect(() => {
    latest.current = onChange
  })

  // Early returns
  if (!Render) return null

  // Render logic
  return <Render field={field} value={value} readOnly={readOnly} onChange={handleChange} />
}
