import { RichHtml } from '@commerce/blocks'
import { createElement as h, type ReactElement, type ReactNode, useId } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import SentOnce from '@/components/theme/sent-once'
import { putOnceSlot, readOnceSlot } from './once-slots'
import { sendOnce } from './send-once'

const request = vi.hoisted(() => ({
  headers: new Map<string, string>(),
  cookies: new Set<string>(),
}))
vi.mock('next/headers', () => ({
  headers: async () => new Headers([...request.headers]),
  cookies: async () => request.cookies,
}))

const LONG = 'Gear that keeps up with you. '.repeat(40)
const client = (type: (props: { children?: ReactNode }) => ReactNode) =>
  Object.assign(type, { $$typeof: Symbol.for('react.client.reference') })

/** Every `SentOnce` in a tree of plain elements. */
function replaced(node: ReactNode): ReactElement<Record<string, unknown>>[] {
  if (Array.isArray(node)) return node.flatMap(replaced)
  if (!node || typeof node !== 'object' || !('props' in node)) return []
  const element = node as ReactElement<Record<string, unknown>>
  return element.type === SentOnce ? [element] : replaced(element.props.children as ReactNode)
}
const unmarked = (html: string) => html.replace(/ data-once="[^"]*"/g, '')

beforeEach(() => {
  request.headers = new Map([['sec-fetch-dest', 'document']])
  request.cookies = new Set()
})

describe('sendOnce', () => {
  const Fixed = async ({ words }: { words: string }) =>
    h(
      'section',
      { className: 'a', style: { color: 'red' } },
      h('p', null, words),
      h('b', null, 'x'),
    )

  it('leaves only a digest in the page data, and the same HTML', async () => {
    const [out] = await sendOnce([h(Fixed, { words: LONG })])
    const [slot] = replaced(out)
    expect(slot?.props.children).toBeUndefined()
    expect(JSON.stringify(slot?.props)).not.toContain('Gear')
    expect(unmarked(renderToStaticMarkup(out))).toBe(
      renderToStaticMarkup(await Fixed({ words: LONG })),
    )
  })

  it('carries the markup when the answer is page data alone, under the same digest', async () => {
    const [page] = await sendOnce([h(Fixed, { words: LONG })])
    for (const [name, value] of [
      ['sec-fetch-dest', 'empty'],
      ['accept', '*/*'], // an older Safari's client navigation
    ] as const) {
      request.headers = new Map([[name, value]])
      const [out] = await sendOnce([h(Fixed, { words: LONG })])
      expect(replaced(out)[0]?.props.children).toBeDefined()
      expect(replaced(out)[0]?.props.digest).toBe(replaced(page)[0]?.props.digest)
    }
  })

  it('carries the markup on the reload after it went missing', async () => {
    request.cookies = new Set(['wc_rerender'])
    const [out] = await sendOnce([h(Fixed, { words: LONG })])
    expect(replaced(out)[0]?.props.children).toBeDefined()
  })

  it('keeps client components, what they are given, and everything around them', async () => {
    const Button = client(({ children }) => h('button', { type: 'button' }, children))
    const inner = h(Fixed, { words: LONG })
    const button = h(Button, null, inner)
    const [out] = await sendOnce([h('div', null, button, h(Fixed, { words: LONG }))])
    const root = out as ReactElement<{ children: ReactElement<{ children: unknown }>[] }>
    expect(root.type).toBe('div')
    expect(root.props.children[0]).toBe(button)
    expect(root.props.children[0]?.props.children).toBe(inner)
    expect(root.props.children[1]?.type).toBe(SentOnce)
  })

  it('does not replace markup with a live prop, a form field React keeps, or little text', async () => {
    const out = await sendOnce([
      h('form', { action: async () => undefined }, h('i', null, 'a')),
      h('div', null, h('select', { defaultValue: 'a' }, h('option', null, LONG))),
      h(Fixed, { words: 'short' }),
    ])
    expect(replaced(out)).toEqual([])
  })

  it('leaves a component that calls a hook, or throws, to React', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const Hook = () => h('p', { id: useId() }, LONG)
    const Missing = () => {
      throw new Error('not found')
    }
    const sections = [h(Hook, { key: 'hook' }), h(Missing, { key: 'missing' })]
    expect(await sendOnce(sections)).toEqual(sections)
    error.mockRestore()
  })

  it('draws sanitised copy as RichHtml does', async () => {
    const copy = h(RichHtml, { html: `<p>${LONG}</p>`, className: 'copy' })
    const [out] = await sendOnce([h('div', null, copy, h(RichHtml, { html: '' }))])
    expect(replaced(out)).toHaveLength(1)
    expect(unmarked(renderToStaticMarkup(out))).toBe(renderToStaticMarkup(h('div', null, copy)))
  })

  it('keeps keys and sections that draw nothing', async () => {
    const out = await sendOnce([null, h(Fixed, { key: 'k', words: LONG })])
    expect(out[0]).toBeNull()
    expect((out[1] as ReactElement).key).toBe('k')
    const [unkeyed] = await sendOnce([h(Fixed, { words: LONG })])
    expect((unkeyed as ReactElement).key).toBeNull()
  })
})

describe('once slots', () => {
  it('can be read again, and are dropped a minute after they were last parked', () => {
    const t0 = Date.now() + 1_000_000
    putOnceSlot('a', h('i'), t0)
    putOnceSlot('b', h('b'), t0)
    putOnceSlot('a', h('i'), t0 + 40_000)
    putOnceSlot('c', h('u'), t0 + 70_000)
    expect(readOnceSlot('a')).toBeDefined()
    expect(readOnceSlot('a')).toBeDefined()
    expect(readOnceSlot('b')).toBeUndefined()
  })
})
