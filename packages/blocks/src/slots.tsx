import type { ComponentConfig } from '@puckeditor/core'
import { createElement, type ElementType, type ReactNode } from 'react'
import type { SlotContent, SlotRender } from './slot-types'

/**
 * Server rendering for Puck slots outside `<Render>`. The storefront draws each
 * template section itself (`renderTemplate`), so a section's slot props arrive
 * as stored content (`[{ type, props }]`). `withServerSlots` swaps each for a
 * render function with the same call shape Puck's editor passes (class, style,
 * element), which draws the children, recursively, with their own slots.
 * Hidden children (`_hidden`, the editor's eye) are skipped, as top-level
 * sections are.
 */

type FieldShape = {
  type?: string
  arrayFields?: Record<string, FieldShape>
  objectFields?: Record<string, FieldShape>
}
type Components = Record<string, ComponentConfig | undefined>
type Item = { type: string; props: Record<string, unknown> }

/** Whether a stored block is switched off with the editor's eye. */
export const isHiddenBlock = (item: { props?: Record<string, unknown> }): boolean =>
  item.props?._hidden === true

/** The screens a block is drawn on when it is not all of them (`_showOn`, the editor's "Show on"). */
const SCREEN_CLASS: Record<string, string> = {
  computer: 'contents max-md:hidden',
  phone: 'contents md:hidden',
}

/** What a block draws, on its own screens only; a block on every screen is left as it is. */
export function onItsScreens(drawn: ReactNode, showOn: unknown, key?: string): ReactNode {
  const className = typeof showOn === 'string' ? SCREEN_CLASS[showOn] : undefined
  return className ? createElement('div', { key, className }, drawn) : drawn
}

function mapSlots(
  value: unknown,
  field: FieldShape | undefined,
  toSlot: (content: SlotContent) => SlotRender,
): unknown {
  if (!field) return value
  if (field.type === 'slot') return toSlot(Array.isArray(value) ? (value as SlotContent) : [])
  if (field.type === 'array' && Array.isArray(value) && field.arrayFields) {
    return value.map((item) => mapFields(item, field.arrayFields ?? {}, toSlot))
  }
  if (field.type === 'object' && value && typeof value === 'object' && field.objectFields) {
    return mapFields(value, field.objectFields, toSlot)
  }
  return value
}

function mapFields(
  value: unknown,
  fields: Record<string, FieldShape>,
  toSlot: (content: SlotContent) => SlotRender,
): unknown {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return value
  const out: Record<string, unknown> = { ...(value as Record<string, unknown>) }
  for (const [key, field] of Object.entries(fields)) {
    if (field?.type === 'slot' || key in out) out[key] = mapSlots(out[key], field, toSlot)
  }
  return out
}

/** Props with every slot (top level, in array items, in objects) as a server renderer. */
export function withServerSlots(
  props: Record<string, unknown>,
  fields: Record<string, unknown> | undefined,
  renderChild: (item: Item) => ReactNode,
): Record<string, unknown> {
  const toSlot =
    (content: SlotContent): SlotRender =>
    (opts = {}) =>
      createElement(
        (opts.as ?? 'div') as ElementType,
        { className: opts.className, style: opts.style },
        ...content
          .filter((c) => !isHiddenBlock(c))
          .map((c, i) => {
            const standIn = opts.later?.(c, i)
            return standIn === undefined ? renderChild(c) : standIn
          }),
      )
  return mapFields(props, (fields ?? {}) as Record<string, FieldShape>, toSlot) as Record<
    string,
    unknown
  >
}

/**
 * One stored block drawn on the server with its defaults, the render context
 * (`puck`) and its slots filled, children included. Null for an unknown type
 * or a hidden block.
 */
export function renderBlock(
  item: Item,
  components: Components,
  puck: Record<string, unknown>,
): ReactNode {
  const config = components[item.type]
  if (!config?.render || isHiddenBlock(item)) return null
  const props = withServerSlots(
    { ...(config.defaultProps as Record<string, unknown> | undefined), ...item.props },
    config.fields as Record<string, unknown> | undefined,
    (child) => renderBlock(child, components, puck),
  )
  const Render = config.render as unknown as (p: Record<string, unknown>) => ReactNode
  // No key for a block without an id (a section's starting content drawn as a preview, before
  // Puck fills the ids): an empty key on every sibling was a duplicate-key error in the editor.
  const id = item.props.id
  const key = id === undefined || id === null || id === '' ? undefined : String(id)
  return onItsScreens(createElement(Render, { key, ...props, puck }), props._showOn, key)
}

/**
 * Runs a block's render, and its slot children's, once and throws the output away, so whatever
 * metadata it reads (a route renderer such as the footer's, the product) is read now rather than
 * when React later draws the element `renderBlock` returns. False when a render throws: the block
 * cannot be drawn this way, and the caller should draw the whole page instead.
 */
export function probeBlock(
  item: Item,
  components: Components,
  puck: Record<string, unknown>,
): boolean {
  const config = components[item.type]
  if (!config?.render || isHiddenBlock(item)) return true
  let ok = true
  const props = withServerSlots(
    { ...(config.defaultProps as Record<string, unknown> | undefined), ...item.props },
    config.fields as Record<string, unknown> | undefined,
    (child) => {
      ok = probeBlock(child, components, puck) && ok
      return null
    },
  )
  try {
    const Render = config.render as unknown as (p: Record<string, unknown>) => unknown
    const out = Render({ ...props, puck })
    if (out instanceof Promise) out.catch(() => undefined)
  } catch {
    return false
  }
  return ok
}
