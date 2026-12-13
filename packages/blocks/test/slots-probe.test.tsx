import type { ComponentConfig } from '@puckeditor/core'
import { describe, expect, it } from 'vitest'
import { dynamicSections } from '../src/sections/dynamic'
import { probeBlock, renderBlock } from '../src/slots'

type Components = Record<string, ComponentConfig | undefined>

/** Metadata whose renderers note every name asked for, as the editor's section redraw does. */
function watchedMetadata() {
  const asked: string[] = []
  const renderers = new Proxy({} as Record<string, unknown>, {
    get(target, name, receiver) {
      if (typeof name === 'string') asked.push(name)
      return Reflect.get(target, name, receiver)
    },
  })
  return { asked, puck: { metadata: { renderers }, isEditing: false } }
}

describe('probeBlock', () => {
  it('reads the Footer renderer up front, which renderBlock alone does not', () => {
    const components = dynamicSections() as unknown as Components
    const footer = { type: 'Footer', props: { id: 'Footer-1', menus: [{ menu: 'footer-shop' }] } }

    const lazy = watchedMetadata()
    renderBlock(footer, components, lazy.puck)
    // The element is drawn later by React: nothing was read yet, so the redraw could not know.
    expect(lazy.asked).toEqual([])

    const probed = watchedMetadata()
    expect(probeBlock(footer, components, probed.puck)).toBe(true)
    expect(probed.asked).toContain('Footer')
  })

  it('reaches slot children', () => {
    const seen: string[] = []
    const components: Components = {
      Group: {
        fields: { content: { type: 'slot' } },
        render: ({ content }: { content: () => unknown }) => content(),
      } as unknown as ComponentConfig,
      Child: {
        render: ({ label }: { label: string }) => {
          seen.push(label)
          return null
        },
      } as unknown as ComponentConfig,
    }
    const group = {
      type: 'Group',
      props: {
        id: 'g',
        content: [
          { type: 'Child', props: { id: 'a', label: 'a' } },
          { type: 'Child', props: { id: 'b', label: 'b', _hidden: true } },
        ],
      },
    }
    expect(probeBlock(group, components, {})).toBe(true)
    expect(seen).toEqual(['a'])
  })

  it('is false when a render throws', () => {
    const components: Components = {
      Broken: {
        render: () => {
          throw new Error('needs the page')
        },
      } as unknown as ComponentConfig,
    }
    expect(probeBlock({ type: 'Broken', props: { id: 'x' } }, components, {})).toBe(false)
  })
})
