/**
 * Variant facts for a product's structured data: which schema.org property each option is
 * (Google's product-variants markup reads `size`, `color`, `material` and `pattern`), and one
 * variant's option values as Product properties. Pure; `productGraph` in `seo.ts` builds the
 * `ProductGroup` from it.
 */

export type LdOption = { name: string; values: { id: string; value: string }[] }

/** Option names Google's `variesBy` understands, lower-cased, to their schema.org property. */
const SCHEMA_PROPS: Record<string, 'size' | 'color' | 'material' | 'pattern'> = {
  size: 'size',
  color: 'color',
  colour: 'color',
  material: 'material',
  pattern: 'pattern',
}

/** Words in a longer option name ("Cable Colour", "Pad size") that name the same property. */
const WORD_PROPS: Record<string, 'size' | 'color' | 'material' | 'pattern'> = {
  ...SCHEMA_PROPS,
  colors: 'color',
  colours: 'color',
  sizes: 'size',
  materials: 'material',
  patterns: 'pattern',
}

/**
 * The schema.org property an option is: its whole name ("Colour"), else the first word of it
 * Google knows ("Switch Colour" is a colour). ASCII words only, as the Rust twin splits them.
 */
const propOf = (name: string) => {
  const lower = name.trim().toLowerCase()
  const whole = SCHEMA_PROPS[lower]
  if (whole) return whole
  for (const word of lower.split(/[^a-z0-9]+/)) {
    const prop = Object.hasOwn(WORD_PROPS, word) ? WORD_PROPS[word] : undefined
    if (prop) return prop
  }
  return undefined
}

/** `variesBy`: the schema.org URL of each option Google understands, in option order. */
export function variesBy(options: readonly LdOption[]): string[] {
  const props = options.flatMap((o) => {
    const prop = propOf(o.name)
    return prop ? [`https://schema.org/${prop}`] : []
  })
  return [...new Set(props)]
}

/**
 * One variant's options as Product properties: `color: "Black"` for the ones Google reads, the
 * rest (switch type, skates) as `additionalProperty` so an agent still sees every choice. A
 * second option of the same property ("Cable colour" after "Colour") goes there too.
 */
export function variantOptionProps(
  options: readonly LdOption[],
  valueIds: readonly string[] | undefined,
): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  const extra: { '@type': 'PropertyValue'; name: string; value: string }[] = []
  for (const option of options) {
    const value = option.values.find((v) => valueIds?.includes(v.id))?.value
    if (!value) continue
    const prop = propOf(option.name)
    if (prop && !(prop in out)) out[prop] = value
    else extra.push({ '@type': 'PropertyValue', name: option.name, value })
  }
  if (extra.length) out.additionalProperty = extra
  return out
}
