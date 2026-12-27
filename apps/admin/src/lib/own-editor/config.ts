/**
 * SOURCE OF TRUTH: what the own editor knows about section and block types. WHAT `ownConfig`
 * turns the section configs (today's Puck `Config`, its `fields`, `defaultProps`, `label`,
 * `categories`) and any `.section` schemas into plain lookups: a type's name, its ONE field list
 * (`fields.ts`), its defaults for a new block, and which types each group may add.
 * `.section` schemas win over a Puck config of the same type. Plain logic, no React.
 */
import { GROUP_SECTIONS, SINGLE_SECTIONS } from '@commerce/core/theme'
import type { SectionSchema } from '@commerce/theme-format'
import { defaultsOf } from '@commerce/theme-format'
import { fieldsFromPuck, fieldsFromSchema, type OwnField } from './fields'

type ComponentLike = {
  label?: string | undefined
  fields?: Record<string, unknown> | undefined
  defaultProps?: Record<string, unknown> | undefined
}

/** The parts of a Puck `Config` read here. */
export type ConfigLike = {
  components: Record<string, unknown>
  categories?:
    | Record<string, { title?: string; components?: string[]; visible?: boolean }>
    | undefined
}

export type AddChoice = { type: string; label: string; category: string }

export type OwnConfig = {
  /** Every type's config as loaded (label, fields, defaults), for the shared block panels. */
  components: Record<string, { label?: string; fields?: Record<string, unknown> } | undefined>
  labelOf(type: string): string
  fieldsOf(type: string): OwnField[]
  /** Raw Puck fields (block signatures and slots read them). */
  puckFieldsOf(type: string): Record<string, unknown> | undefined
  /** The keys of a type's slots (nested blocks), in field order. */
  slotsOf(type: string): string[]
  defaultsOf(type: string): Record<string, unknown>
  /** What can be added to the header group, the page, or the footer group. */
  addable(part: string): AddChoice[]
  /** Blocks a slot can take: its `allow` list, else any type that is not a section. */
  blockChoices(type: string, slot: string): AddChoice[]
}

const isSectionType = (type: string) =>
  !GROUP_SECTIONS.header.includes(type) && !GROUP_SECTIONS.footer.includes(type)

export function ownConfig(
  config: ConfigLike,
  schemas: Record<string, SectionSchema> = {},
): OwnConfig {
  const component = (type: string) => config.components[type] as ComponentLike | undefined
  const fieldMap = new Map<string, OwnField[]>()
  const choices: AddChoice[] = Object.entries(config.categories ?? {}).flatMap(([key, cat]) =>
    cat.visible === false
      ? []
      : (cat.components ?? []).map((type) => ({
          type,
          label: component(type)?.label ?? type,
          category: cat.title ?? key,
        })),
  )
  for (const [type, schema] of Object.entries(schemas))
    choices.push({ type, label: schema.name, category: 'Sections' })
  const listed = new Set(choices.map((c) => c.type))
  return {
    components: config.components as OwnConfig['components'],
    labelOf: (type) => schemas[type]?.name ?? component(type)?.label ?? type,
    fieldsOf(type) {
      let list = fieldMap.get(type)
      if (!list) {
        const schema = schemas[type]
        list = schema ? fieldsFromSchema(schema) : fieldsFromPuck(component(type)?.fields)
        fieldMap.set(type, list)
      }
      return list
    },
    puckFieldsOf: (type) => component(type)?.fields,
    slotsOf: (type) =>
      Object.entries(component(type)?.fields ?? {})
        .filter(([, f]) => (f as { type?: string } | null)?.type === 'slot')
        .map(([key]) => key),
    defaultsOf(type) {
      const schema = schemas[type]
      if (schema) return defaultsOf(schema.settings)
      return structuredClone(component(type)?.defaultProps ?? {})
    },
    addable(part) {
      if (part === 'header' || part === 'footer') {
        const allowed = GROUP_SECTIONS[part]
        return allowed
          .filter((t) => component(t) && !SINGLE_SECTIONS.has(t))
          .map((type) => ({ type, label: component(type)?.label ?? type, category: '' }))
      }
      return choices.filter((c) => isSectionType(c.type) && !SINGLE_SECTIONS.has(c.type))
    },
    blockChoices(type, slot) {
      const field = component(type)?.fields?.[slot] as { allow?: string[] } | undefined
      const types =
        field?.allow ??
        Object.keys(config.components).filter(
          (t) => !listed.has(t) && isSectionType(t) && !SINGLE_SECTIONS.has(t),
        )
      return types
        .filter((t) => component(t))
        .map((t) => ({ type: t, label: component(t)?.label ?? t, category: '' }))
    },
  }
}
