/**
 * SOURCE OF TRUTH: turning one of our older section configs (Puck `ComponentConfig` fields in
 * `packages/blocks`) into `.section` front matter, for moving sections over one by one.
 * WHAT keys stay exactly as they are (camelCase too), so saved theme data needs no change; what
 * cannot be said in the new format comes back in `warnings` and as a `#` comment line.
 * Structural types only: no Puck import. Pure.
 */
import { autoLabel } from './labels'
import type { SettingValue } from './types'

/** The parts of a Puck field this converter reads. */
export type PuckFieldLike = {
  type: string
  label?: string | undefined
  options?: readonly { label: string; value: unknown }[] | undefined
  min?: number | undefined
  max?: number | undefined
  step?: number | undefined
  objectFields?: Record<string, PuckFieldLike> | undefined
  arrayFields?: Record<string, PuckFieldLike> | undefined
  defaultItemProps?: Record<string, unknown> | undefined
  /** Our own marker on a text field that holds a video (`framed.tsx` `videoField`). */
  video?: string | undefined
  visibleIf?: { field: string; is?: unknown; not?: unknown; empty?: boolean } | undefined
}

export type PuckConfigLike = {
  label?: string | undefined
  fields?: Record<string, PuckFieldLike> | undefined
  defaultProps?: Record<string, unknown> | undefined
}

export type ConvertResult = { text: string; warnings: string[] }

const WORD = /^[A-Za-z_0-9][A-Za-z0-9_-]*$/

const quote = (s: string) =>
  `"${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n')}"`

const isValue = (v: unknown): v is SettingValue =>
  typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean'

/** A value as the front matter writes it: bare words only where `bare` (select choices). */
function writeValue(v: SettingValue, bare = false): string {
  if (typeof v !== 'string') return String(v)
  return bare && WORD.test(v) && v !== 'true' && v !== 'false' && !/^-?\d/.test(v) ? v : quote(v)
}

const isBoolRadio = (f: PuckFieldLike) =>
  (f.type === 'radio' || f.type === 'select') &&
  f.options?.length === 2 &&
  f.options.every((o) => typeof o.value === 'boolean')

const hasKeys = (f: PuckFieldLike, keys: string[]) =>
  f.type === 'object' &&
  f.objectFields !== undefined &&
  keys.every((k) => k in (f.objectFields ?? {}))

/** The new setting type for a Puck field, or null when there is none. */
function typeOf(key: string, f: PuckFieldLike): string | null {
  const k = key.toLowerCase()
  if (f.type === 'text') {
    if (f.video) return 'video'
    if (/product(handle)?$/.test(k)) return 'product'
    if (/collection(handle)?$/.test(k)) return 'collection'
    if (/menu(handle)?$/.test(k)) return 'menu'
    if (/colou?r$/.test(k)) return 'color'
    return 'text'
  }
  if (f.type === 'textarea' || f.type === 'richtext') return f.type
  if (f.type === 'number') return f.min !== undefined && f.max !== undefined ? 'range' : 'number'
  if (isBoolRadio(f)) return 'checkbox'
  if (f.type === 'radio' || f.type === 'select') return 'select'
  if (hasKeys(f, ['url', 'alt'])) return 'image'
  if (hasKeys(f, ['label', 'href'])) return 'link'
  return null
}

function whenOf(v: PuckFieldLike['visibleIf']): string {
  if (!v) return ''
  if (v.empty === false) return `, when ${v.field} set`
  if ('is' in v && isValue(v.is)) return `, when ${v.field} is ${writeValue(v.is, true)}`
  if ('not' in v && isValue(v.not)) return `, when ${v.field} not ${writeValue(v.not, true)}`
  return ''
}

/** One setting line (without indent), or a `#` comment and a warning when it cannot be said. */
function settingLine(
  key: string,
  f: PuckFieldLike,
  def: unknown,
  warnings: string[],
  where: string,
): string {
  const type = typeOf(key, f)
  if (!type) {
    const why = f.type === 'slot' ? 'nested blocks (a slot)' : `a ${f.type} field`
    warnings.push(`${where}"${key}" is ${why}; not converted.`)
    return `# ${key}: not converted (${why})`
  }
  let line = `${key}: ${type}`
  if (type === 'select') {
    const opts = (f.options ?? []).filter((o) => isValue(o.value))
    line += `(${opts
      .map((o) => {
        const v = o.value as SettingValue
        return o.label === autoLabel(String(v))
          ? writeValue(v, true)
          : `${writeValue(v, true)} ${quote(o.label)}`
      })
      .join(', ')})`
  } else if (
    (type === 'range' || type === 'number') &&
    f.min !== undefined &&
    f.max !== undefined
  ) {
    line += `(${f.min}..${f.max}${f.step !== undefined && f.step !== 1 ? `, step ${f.step}` : ''})`
  }
  const canDefault = !['image', 'link', 'video'].includes(type)
  if (canDefault && isValue(def)) {
    const fits =
      (type === 'checkbox' && typeof def === 'boolean') ||
      ((type === 'range' || type === 'number') && typeof def === 'number') ||
      (type === 'select' && (f.options ?? []).some((o) => o.value === def)) ||
      (!['checkbox', 'range', 'number', 'select'].includes(type) &&
        typeof def === 'string' &&
        !(type === 'color' && def !== '' && !/^#[0-9a-f]{3,8}$/i.test(def)))
    if (fits && !(type === 'color' && def === ''))
      line += ` = ${writeValue(def, type === 'select')}`
    else if (!fits)
      warnings.push(
        `${where}"${key}": default ${JSON.stringify(def)} does not fit a ${type}; left out.`,
      )
  }
  if (f.label && f.label !== autoLabel(key)) line += `, label ${quote(f.label)}`
  return line + whenOf(f.visibleIf)
}

/**
 * Front matter for a Puck section config. `name` is the section's name (its Puck label when
 * the config has none). Array fields become a block kind named after the list's key, so the
 * migration knows where its items were stored.
 */
export function fromPuckConfig(name: string, config: PuckConfigLike): ConvertResult {
  const warnings: string[] = []
  const fields = config.fields ?? {}
  const defaults = config.defaultProps ?? {}
  const settings: string[] = []
  const blocks: string[] = []
  for (const [key, f] of Object.entries(fields)) {
    if (f.type === 'array' && f.arrayFields) {
      const label = f.label && f.label !== autoLabel(key) ? `label ${quote(f.label)}` : ''
      const max = f.max !== undefined ? `max ${f.max}` : ''
      blocks.push(`  ${key}: ${[max, label].filter(Boolean).join(', ')}`.trimEnd())
      for (const [k, sub] of Object.entries(f.arrayFields))
        blocks.push(`    ${settingLine(k, sub, f.defaultItemProps?.[k], warnings, `${key}.`)}`)
      continue
    }
    settings.push(`  ${settingLine(key, f, defaults[key], warnings, '')}`)
  }
  const title = config.label ?? name
  const out = ['---', `name: ${/\s#|^"/.test(title) ? quote(title) : title}`]
  if (settings.length) out.push('settings:', ...settings)
  if (blocks.length) out.push('blocks:', ...blocks)
  out.push('---')
  return { text: `${out.join('\n')}\n`, warnings }
}
