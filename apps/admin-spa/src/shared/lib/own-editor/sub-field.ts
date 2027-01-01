'use client'

/**
 * SOURCE OF TRUTH: who draws a sub-field (an array card's field, an object's sub-field). WHAT
 * `SubFieldContext` holds a field renderer; `StableAutoField` uses it when set (the own editor
 * sets its field registry here), and Puck's `AutoField` otherwise (the Puck editor, unchanged).
 */
import { type ComponentType, createContext } from 'react'

export type SubFieldProps = {
  field: unknown
  value: unknown
  readOnly?: boolean | undefined
  onChange: (value: unknown) => void
}

export const SubFieldContext = createContext<ComponentType<SubFieldProps> | null>(null)
