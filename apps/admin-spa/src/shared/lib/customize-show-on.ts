/**
 * SOURCE OF TRUTH: "Show on: Computer, Phone" (Figma "Editor sidebars · Shopify copy", frame 87).
 * WHAT: reads and writes which screens a section or block is drawn on. / WHY: some types already
 * kept that in a setting of their own (a section's two yes/no settings, a Group's "Show on", a
 * custom block's three); those keep their setting, so a saved theme draws as before, and every
 * other type uses the block-wide `_showOn`. / WHERE: `show-on-field.tsx`, the Layers rows. Pure.
 */
import type { TemplateSection } from '@commerce/core/theme'

export type Screens = { computer: boolean; phone: boolean }

type Props = TemplateSection['props']
type Field = { objectFields?: Record<string, Field> | undefined } | undefined
type Fields = Record<string, unknown> | undefined

const at = (fields: Fields, ...path: string[]): Field =>
  path.reduce<Field>((f, key) => f?.objectFields?.[key], {
    objectFields: fields as Record<string, Field> | undefined,
  })

type Home = 'settings' | 'style' | 'group' | 'block'

/** Which setting of the type holds it. */
function homeOf(fields: Fields): Home {
  if (at(fields, 'settings', 'advanced', 'showOnMobile')) return 'settings'
  if (at(fields, 'style', 'visibility')) return 'style'
  return at(fields, 'showOn') ? 'group' : 'block'
}

const object = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' ? (value as Record<string, unknown>) : {}

/** The Group block's five choices as the two buttons; a tablet counts as a computer. */
const GROUP: Record<string, Screens> = {
  phone: { computer: false, phone: true },
  phoneTablet: { computer: false, phone: true },
  tabletUp: { computer: true, phone: false },
  computer: { computer: true, phone: false },
}

/** The screens a block is drawn on; neither while it is hidden. */
export function screensOf(props: Props, fields: Fields): Screens {
  if (props._hidden === true) return { computer: false, phone: false }
  const home = homeOf(fields)
  if (home === 'settings') {
    const advanced = object(object(props.settings).advanced)
    return { computer: advanced.showOnDesktop !== false, phone: advanced.showOnMobile !== false }
  }
  if (home === 'style') {
    const v = object(object(props.style).visibility)
    return { computer: v.desktop !== false, phone: v.mobile !== false }
  }
  if (home === 'group') return GROUP[String(props.showOn)] ?? { computer: true, phone: true }
  return { computer: props._showOn !== 'phone', phone: props._showOn !== 'computer' }
}

/** Props drawn on these screens. Neither is the eye's Hide, which shows everywhere again. */
export function withScreens(props: Props, fields: Fields, screens: Screens): Props {
  const none = !screens.computer && !screens.phone
  const { computer, phone } = none ? { computer: true, phone: true } : screens
  const { _hidden, _showOn, ...rest } = props
  const base: Props = { ...rest, ...(none ? { _hidden: true } : {}) } as Props
  const home = homeOf(fields)
  if (home === 'settings') {
    const settings = object(props.settings)
    const advanced = { ...object(settings.advanced), showOnMobile: phone, showOnDesktop: computer }
    return { ...base, settings: { ...settings, advanced } }
  }
  if (home === 'style') {
    const visibility = { mobile: phone, tablet: computer, desktop: computer }
    return { ...base, style: { ...object(props.style), visibility } }
  }
  const only = computer && phone ? null : computer ? 'computer' : 'phone'
  if (home === 'group')
    return { ...base, showOn: only === null ? 'all' : only === 'computer' ? 'tabletUp' : 'phone' }
  return only ? { ...base, _showOn: only } : base
}

/** The one screen it is drawn on, for the Layers icon; null for both or neither. */
export function onlyScreen(props: Props, fields: Fields): keyof Screens | null {
  const { computer, phone } = screensOf(props, fields)
  return computer === phone ? null : computer ? 'computer' : 'phone'
}
