'use client'

import type { ComponentProps, ReactNode } from 'react'
import { ownEditorContent } from '@/data/own-editor'
import { useCopy } from '@/hooks/use-copy'
import type { FieldShape } from '@/lib/own-editor/fields'
import CustomizeArrayField from '../customize/customize-array-field'
import CustomizeNumberField from '../customize/customize-number-field'
import CustomizeObjectField from '../customize/customize-object-field'
import CustomizeRadioField from '../customize/customize-radio-field'
import CustomizeSelectField from '../customize/customize-select-field'
import CustomizeTextField from '../customize/customize-text-field'
import FieldFrame from '../customize/field-frame'
import OwnRichTextField from './own-richtext-field'

type OwnFieldControlProps = {
  field: unknown
  value: unknown
  onChange: (value: unknown) => void
  /** The setting's key (a label when the field has none). */
  name?: string | undefined
  id?: string | undefined
  readOnly?: boolean | undefined
}

/** A Puck `custom` field draws itself; it gets the same props Puck hands it. */
type CustomRender = (props: {
  field: unknown
  name: string
  id: string
  value: unknown
  onChange: (value: unknown) => void
  readOnly?: boolean | undefined
}) => ReactNode

/**
 * The own editor's field registry: one setting drawn by the same `customize-*-field` component
 * the Puck editor uses for its type. Rich text is a plain text box for now (the Tiptap editor
 * lives inside Puck); its HTML is kept as typed.
 */
export default function OwnFieldControl({
  field: raw,
  value,
  onChange,
  name = '',
  id,
  readOnly,
}: OwnFieldControlProps) {
  // Hooks
  const copy = useCopy(ownEditorContent.inspector)

  // Render logic
  const field = raw as FieldShape
  const help =
    typeof (field.metadata as { help?: unknown } | undefined)?.help === 'string'
      ? String((field.metadata as { help: string }).help)
      : null
  const common = { field, value, onChange, name, id, readOnly }
  let control: ReactNode
  switch (field.type) {
    case 'text':
    case 'textarea':
      control = <CustomizeTextField {...(common as ComponentProps<typeof CustomizeTextField>)} />
      break
    case 'richtext':
      control = (
        <OwnRichTextField
          label={field.label ?? name}
          value={value}
          onChange={onChange as (html: string) => void}
        />
      )
      break
    case 'number':
      control = (
        <CustomizeNumberField {...(common as ComponentProps<typeof CustomizeNumberField>)} />
      )
      break
    case 'select':
      control = (
        <CustomizeSelectField {...(common as ComponentProps<typeof CustomizeSelectField>)} />
      )
      break
    case 'radio':
      control = <CustomizeRadioField {...(common as ComponentProps<typeof CustomizeRadioField>)} />
      break
    case 'array':
      control = (
        <CustomizeArrayField
          {...(common as unknown as ComponentProps<typeof CustomizeArrayField>)}
        />
      )
      break
    case 'object':
      control = (
        <CustomizeObjectField {...(common as ComponentProps<typeof CustomizeObjectField>)} />
      )
      break
    case 'custom':
      control =
        typeof field.render === 'function' ? (
          (field.render as CustomRender)({
            field,
            name,
            id: id ?? name,
            value,
            onChange,
            readOnly,
          })
        ) : (
          <FieldFrame label={field.label ?? name}>
            <p className="text-caption text-muted-foreground">{copy.notYet}</p>
          </FieldFrame>
        )
      break
    default:
      control = null
  }
  return (
    <>
      {control}
      {help ? <p className="mt-1.5 text-caption text-muted-foreground">{help}</p> : null}
    </>
  )
}
