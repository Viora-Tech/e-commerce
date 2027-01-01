'use client'

import { AutoField, type Field } from '@puckeditor/core'
import type { SubFieldProps } from '@/lib/own-editor/sub-field'

/**
 * Puck's public `AutoField` as the sub-field renderer (`SubFieldContext`) of the Puck editor:
 * `StableAutoField` draws through whichever renderer the editor around it provides, so the own
 * editor's bundle carries no Puck.
 */
export default function PuckAutoField({ field, value, readOnly, onChange }: SubFieldProps) {
  return <AutoField field={field as Field} value={value} readOnly={readOnly} onChange={onChange} />
}
