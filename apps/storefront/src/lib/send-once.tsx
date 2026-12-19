import 'server-only'
import { createHash } from 'node:crypto'
import { RichHtml } from '@commerce/blocks'
import { cookies, headers } from 'next/headers'
import {
  createElement,
  Fragment,
  isValidElement,
  type Key,
  type ReactElement,
  type ReactNode,
} from 'react'
import SentOnce from '@/components/theme/sent-once'
import { flightOnlyRequest } from '@/lib/flight-request'
import { putOnceSlot } from '@/lib/once-slots'
import { RERENDER_COOKIE } from '@/lib/themed-rerender'

/**
 * Sends a page's fixed markup once.
 *
 * What a server component draws reaches the browser twice: as HTML, and again as page data (the
 * RSC payload) for React to hydrate. Markup with no client component in it has nothing to
 * hydrate. `sendOnce` draws a section's server components itself, finds the largest elements that
 * are plain markup all the way down, and puts a small client component in their place
 * (`components/theme/sent-once.tsx`): the HTML render writes the same elements it would have
 * written, and the page data carries only a digest of them.
 *
 * Client components and everything passed to them are left alone, as is any server component that
 * cannot be drawn here (one that calls a hook, or throws): React draws those as before.
 */

type Props = Record<string, unknown>

/**
 * A drawn node. `text` spells out fixed markup, for its size and digest; null when a client
 * component (or anything else the browser must handle) is in it, and then its fixed parts are
 * already replaced.
 */
type Drawn = { node: ReactNode; text: string | null }

type Fixed = { element: ReactElement<Props>; text: string; inner: number }

/** How one request sends fixed markup: parked for the HTML, or along with the page data. */
type Mode = { parked: boolean; fixed: WeakMap<object, Fixed> }

/** Markup shorter than this stays as it is: the replacement itself takes about this much. */
const MIN_LENGTH = 600

const CLIENT = Symbol.for('react.client.reference')

/** React moves these to the head, or treats them as resources, or keeps their form state. */
const REACT_OWNED = new Set([
  'html',
  'head',
  'body',
  'script',
  'link',
  'meta',
  'base',
  'style',
  'title',
  'input',
  'textarea',
  'select',
  'optgroup',
  'option',
])

const asIs = (node: ReactNode): Drawn => ({ node, text: null })

const isPlain = (value: unknown): boolean =>
  value === null || ['string', 'number', 'boolean', 'undefined'].includes(typeof value)

/** A host element's prop that HTML alone carries: no function, ref or other live value. */
function isFixedProp(name: string, value: unknown): boolean {
  if (name === 'autoFocus' || name === 'ref') return value === undefined || value === null
  if (isPlain(value)) return true
  if (name !== 'style' && name !== 'dangerouslySetInnerHTML') return false
  return Object.values(value as object).every(isPlain)
}

/** An element again with other children, spread so React sees them as it did in the JSX. */
function rebuild(type: ReactElement['type'], key: Key | null, props: Props, children: ReactNode) {
  const all = key === null ? props : { ...props, key }
  if (children === undefined) return createElement(type, all)
  return Array.isArray(children)
    ? createElement(type, all, ...children)
    : createElement(type, all, children)
}

/** `RichHtml` outside a client section: the server's sanitised copy in a plain element. */
function richHtml({ html, className }: Props): ReactNode {
  if (!html) return null
  return createElement('div', { className, dangerouslySetInnerHTML: { __html: html as string } })
}

/** Replaces the fixed elements of a fixed node that are worth it. */
function seal(node: ReactNode, mode: Mode): ReactNode {
  if (Array.isArray(node)) return node.map((child) => seal(child, mode))
  if (!isValidElement<Props>(node)) return node
  if (node.type === Fragment) {
    return rebuild(Fragment, node.key, {}, seal(node.props.children as ReactNode, mode))
  }
  const fixed = mode.fixed.get(node)
  if (!fixed || fixed.inner < MIN_LENGTH) return node

  const digest = createHash('sha256').update(fixed.text).digest('base64url').slice(0, 12)
  const { children, ...attrs } = fixed.element.props
  if (mode.parked) putOnceSlot(digest, fixed.element)
  const props = { tag: fixed.element.type as string, digest, attrs }
  return rebuild(SentOnce, node.key, props, mode.parked ? undefined : (children as ReactNode))
}

const sealed = ({ node, text }: Drawn, mode: Mode): ReactNode =>
  text === null ? node : seal(node, mode)

async function drawHost(element: ReactElement<Props>, mode: Mode): Promise<Drawn> {
  const { children, ...attrs } = element.props
  const type = element.type as string
  const inside = await draw(children as ReactNode, mode)
  const names = Object.keys(attrs).filter((name) => attrs[name] !== undefined)
  const fixed =
    inside.text !== null &&
    !REACT_OWNED.has(type) &&
    names.every((name) => isFixedProp(name, attrs[name]))
  if (!fixed) return asIs(rebuild(type, element.key, attrs, sealed(inside, mode)))

  const kept = Object.fromEntries(names.map((name) => [name, attrs[name]]))
  const drawn = rebuild(type, element.key, kept, inside.node) as ReactElement<Props>
  const text = `<${type} ${JSON.stringify(kept)}>${inside.text}</${type}>`
  mode.fixed.set(drawn, { element: drawn, text, inner: inside.text?.length ?? 0 })
  return { node: drawn, text }
}

async function drawElement(element: ReactElement<Props>, mode: Mode): Promise<Drawn> {
  const { type, key, props } = element
  if (typeof type === 'string') return drawHost(element, mode)
  if (type === Fragment) {
    const inside = await draw(props.children as ReactNode, mode)
    return { node: rebuild(Fragment, key, {}, inside.node), text: inside.text }
  }
  const component = type as unknown
  if (component === RichHtml) return draw(keyed(richHtml(props), key), mode)
  if (typeof component !== 'function') return asIs(element)
  if ((component as { $$typeof?: unknown }).$$typeof === CLIENT) return asIs(element)
  let drawn: ReactNode
  try {
    drawn = await (component as (p: Props) => ReactNode | Promise<ReactNode>)(props)
  } catch {
    // A hook, a not-found, a failed read: React draws it, and reports it, where it always did.
    return asIs(element)
  }
  return draw(keyed(drawn, key), mode)
}

const keyed = (node: ReactNode, key: Key | null): ReactNode =>
  key === null ? node : <Fragment key={key}>{node}</Fragment>

async function draw(node: ReactNode, mode: Mode): Promise<Drawn> {
  if (node === null || node === undefined || typeof node === 'boolean') return { node, text: '' }
  if (typeof node === 'string' || typeof node === 'number') {
    return { node, text: JSON.stringify(node) }
  }
  if (Array.isArray(node)) {
    const all = await Promise.all(node.map((child: ReactNode) => draw(child, mode)))
    if (all.every((one) => one.text !== null)) {
      return { node: all.map((one) => one.node), text: `[${all.map((o) => o.text).join()}]` }
    }
    return asIs(all.map((one) => sealed(one, mode)))
  }
  return isValidElement<Props>(node) ? drawElement(node, mode) : asIs(node)
}

/**
 * Whether the answer to this request is a page the browser will parse as HTML. Asked more
 * strictly than `flightOnlyRequest`: an older Safari names no fetch destination, and a client
 * navigation there must get the markup with the page data.
 */
async function documentRequest(): Promise<boolean> {
  if (await flightOnlyRequest()) return false
  const h = await headers()
  return h.has('sec-fetch-dest') || (h.get('accept') ?? '').includes('text/html')
}

/**
 * Sections ready for the page, their fixed markup sent once. On a request answered with page data
 * alone (a client navigation, an action's refresh), and on the reload after markup went missing
 * (`themed-rerender.ts`), the same components carry the markup themselves.
 */
export async function sendOnce(sections: ReactNode[]): Promise<ReactNode[]> {
  const parked = !(await cookies()).has(RERENDER_COOKIE) && (await documentRequest())
  // Off React's own render pass, so a component that calls a hook fails here instead of
  // reading the hooks of the component being rendered.
  await Promise.resolve()
  const mode: Mode = { parked, fixed: new WeakMap() }
  return Promise.all(sections.map(async (section) => sealed(await draw(section, mode), mode)))
}
