/** Our own themes' one-file section format (docs/theme-format.md). Pure, browser safe. */
export {
  type ConvertResult,
  fromPuckConfig,
  type PuckConfigLike,
  type PuckFieldLike,
} from './from-puck'
export { parseFrontMatter, valueProblem } from './front-matter'
export { autoLabel } from './labels'
export { scopeClass, scopeCss } from './scope-css'
export { parseSectionFile, type SectionFile } from './section-file'
export * from './types'

import type { BlockDef, Preset, SectionSchema, SettingField, SettingValue } from './types'

/** The starting settings of a section or block: each field's default, when it has one. */
export function defaultsOf(fields: readonly SettingField[]): Record<string, SettingValue> {
  const out: Record<string, SettingValue> = {}
  for (const f of fields) if (f.default !== undefined) out[f.key] = f.default
  return out
}

/**
 * What a preset adds: the section's settings (defaults with the preset's changes over them) and
 * its blocks, each with its own defaults. Without presets the section offers one, named after it.
 */
export function presetContent(
  schema: SectionSchema,
  preset?: Preset,
): {
  settings: Record<string, SettingValue>
  blocks: { type: string; settings: Record<string, SettingValue> }[]
} {
  const p = preset ?? schema.presets[0]
  const byType = new Map<string, BlockDef>(schema.blocks.map((b) => [b.type, b]))
  return {
    settings: { ...defaultsOf(schema.settings), ...(p?.settings ?? {}) },
    blocks: (p?.blocks ?? []).map((type) => ({
      type,
      settings: defaultsOf(byType.get(type)?.settings ?? []),
    })),
  }
}
