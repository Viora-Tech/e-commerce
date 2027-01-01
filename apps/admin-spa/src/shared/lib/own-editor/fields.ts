/**
 * SOURCE OF TRUTH: the own editor's ONE field list (docs/research/2026-12-own-editor.md, phase 1).
 * WHAT a section or block type's settings as `OwnField`s: a key and a field object in the shape
 * our `customize-*-field` components already take (Puck's field shape: `type`, `label`,
 * `options`, `min`/`max`…). Two sources feed it: our older sections' Puck `fields`, and a
 * `.section` file's `SectionSchema` (`@commerce/theme-format`). Plain logic, no React.
 */
import type { SectionSchema, SettingField, VisibleIf } from '@commerce/theme-format'

/** A field as the field components take it (Puck's field shape; extra keys pass through). */
export type FieldShape = {
  type: string
  label?: string | undefined
  options?: readonly { label: string; value: unknown }[] | undefined
  visibleIf?: VisibleIf | undefined
  [key: string]: unknown
}

export type OwnField = { key: string; field: FieldShape }

/** Field kinds the inspector draws (the rest, e.g. `slot`, are blocks shown in Layers). */
const DRAWN = new Set([
  'text',
  'textarea',
  'number',
  'select',
  'radio',
  'richtext',
  'array',
  'object',
  'custom',
])

/** Our older sections: their Puck `fields`, in order, without slots (those are Layers rows). */
export function fieldsFromPuck(fields: Record<string, unknown> | undefined): OwnField[] {
  if (!fields) return []
  return Object.entries(fields).flatMap(([key, raw]) => {
    const field = raw as FieldShape | null
    if (!field || typeof field !== 'object' || !DRAWN.has(String(field.type))) return []
    return [{ key, field }]
  })
}

const YES_NO = [
  { label: 'Yes', value: true },
  { label: 'No', value: false },
] as const

/** One `.section` setting as the field components take it. */
export function fieldFromSetting(s: SettingField): FieldShape {
  const base = {
    label: s.label,
    placeholder: s.placeholder,
    metadata: s.info ? { help: s.info } : undefined,
    visibleIf: s.visibleIf,
  }
  switch (s.type) {
    case 'text':
    case 'link':
    case 'url':
    case 'color_scheme':
    case 'font_picker':
    case 'blog':
    case 'article':
    case 'page':
      return { ...base, type: 'text' }
    case 'html':
      return { ...base, type: 'textarea' }
    case 'inline_richtext':
      return { ...base, type: 'richtext' }
    case 'product_list':
      return { ...base, type: 'text', productPicker: true }
    case 'collection_list':
      return { ...base, type: 'text', collectionPicker: 'pick' }
    case 'video_url':
      return { ...base, type: 'text', video: 'embed' }
    case 'textarea':
      return { ...base, type: 'textarea' }
    case 'richtext':
      return { ...base, type: 'richtext' }
    case 'number':
      return { ...base, type: 'number', min: s.min, max: s.max, step: s.step, unit: s.unit }
    case 'range':
      return {
        ...base,
        type: 'number',
        min: s.min ?? 0,
        max: s.max ?? 100,
        step: s.step,
        unit: s.unit,
      }
    case 'checkbox':
      return { ...base, type: 'radio', options: YES_NO }
    case 'select':
      return { ...base, type: 'select', options: s.options ?? [] }
    case 'color':
      return { ...base, type: 'text', colourPicker: true }
    case 'product':
      return { ...base, type: 'text', productPicker: true }
    case 'collection':
      return { ...base, type: 'text', collectionPicker: 'pick' }
    case 'menu':
      return { ...base, type: 'text', menuPicker: true }
    case 'video':
      return { ...base, type: 'text', video: 'embed' }
    case 'image':
      return {
        ...base,
        type: 'object',
        objectFields: { url: { type: 'text' }, alt: { type: 'text' } },
      }
  }
}

/** A `.section` file's settings (or one block kind's) as the same field list. */
export function fieldsFromSchema(schema: SectionSchema, blockType?: string): OwnField[] {
  const settings = blockType
    ? (schema.blocks.find((b) => b.type === blockType)?.settings ?? [])
    : schema.settings
  return settings.map((s) => ({ key: s.key, field: fieldFromSetting(s) }))
}

const isEmpty = (v: unknown) => v === undefined || v === null || v === ''

/** Whether a field shows, by its `visibleIf` against the node's settings (missing: always). */
export function isFieldVisible(field: FieldShape, props: Readonly<Record<string, unknown>>) {
  const rule = field.visibleIf
  if (!rule) return true
  const other = props[rule.field]
  if ('is' in rule) return other === rule.is
  if ('not' in rule) return other !== rule.not
  return !isEmpty(other)
}
