/** SOURCE OF TRUTH: the typed schema of one `.section` file (docs/theme-format.md). WHAT the shape the editor's fields panel reads. No dependencies. */

/** Our setting types (the ones error messages suggest). */
export const OWN_SETTING_TYPES = [
  'text',
  'textarea',
  'richtext',
  'number',
  'range',
  'checkbox',
  'select',
  'color',
  'image',
  'link',
  'product',
  'collection',
  'menu',
  'video',
] as const
/** Shopify's own types, accepted so a converted Shopify section keeps its settings as they are. */
export const SHOPIFY_SETTING_TYPES = [
  'url',
  'inline_richtext',
  'html',
  'color_scheme',
  'font_picker',
  'product_list',
  'collection_list',
  'blog',
  'article',
  'page',
  'video_url',
] as const
export const SETTING_TYPES = [...OWN_SETTING_TYPES, ...SHOPIFY_SETTING_TYPES] as const
export type SettingType = (typeof SETTING_TYPES)[number]

/** A plain value written in the front matter: a quoted text, a number, true/false or a bare word. */
export type SettingValue = string | number | boolean

export type SelectOption = { value: string | number; label: string }

/**
 * Show the field only when another setting matches. The same shape our Puck fields already use
 * (`packages/blocks` `visibleIf`): `is`, `not`, or `empty: false` (the other setting is set).
 */
export type VisibleIf =
  | { field: string; is: SettingValue }
  | { field: string; not: SettingValue }
  | { field: string; empty: false }

export type SettingField = {
  key: string
  type: SettingType
  /** Always filled: the written `label "…"`, otherwise made from the key (`show_badge` → "Show badge"). */
  label: string
  default?: SettingValue | undefined
  options?: SelectOption[] | undefined
  min?: number | undefined
  max?: number | undefined
  step?: number | undefined
  unit?: string | undefined
  info?: string | undefined
  placeholder?: string | undefined
  visibleIf?: VisibleIf | undefined
  /** 1-based line in the file, for "go to" from the editor. */
  line: number
}

export type BlockDef = {
  type: string
  label: string
  max?: number | undefined
  min?: number | undefined
  settings: SettingField[]
  line: number
}

export type Preset = {
  name: string
  /** Block kinds the preset starts with, in order. */
  blocks: string[]
  /** Settings this preset changes from their defaults. */
  settings: Record<string, SettingValue>
  line: number
}

export type SectionSchema = {
  name: string
  description?: string | undefined
  limit?: number | undefined
  /** `blocks: max N`: blocks of all kinds together. */
  maxBlocks?: number | undefined
  settings: SettingField[]
  blocks: BlockDef[]
  presets: Preset[]
}

/** A problem in the file, in plain words. Line and column are 1-based. */
export type FormatError = { line: number; column: number; message: string }

export type ParseResult = { schema: SectionSchema; errors: FormatError[] }
