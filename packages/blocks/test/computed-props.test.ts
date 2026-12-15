import { withoutComputed } from '@commerce/core/theme'
import type { ComponentConfig } from '@puckeditor/core'
import { describe, expect, it } from 'vitest'
import { createBlocksConfig } from '../src/puck-config'

/** SOURCE OF TRUTH: opening a page is not an edit. WHAT every block's `resolveData` only changes what `withoutComputed` (`@commerce/core/theme`) leaves out of a comparison. WHY a block that works out one more setting on load would make Customize say "Unsaved changes" and write a draft the moment the page opens. No database. */

const config = createBlocksConfig(async () => [])
const components = Object.entries(config.components) as unknown as [string, ComponentConfig][]

const compared = (type: string, props: Record<string, unknown>) =>
  JSON.stringify(
    withoutComputed({ root: {}, content: [{ type, props: { ...props, id: 'x' } }] as never })
      .content[0]?.props,
    (_k, v) =>
      v && typeof v === 'object' && !Array.isArray(v)
        ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a.localeCompare(b)))
        : v,
  )

describe('settings a block works out on load', () => {
  const resolving = components.filter(([, c]) => c.resolveData)

  it.each(resolving)('%s never reads as an edit', async (type, component) => {
    const saved = (component.defaultProps ?? {}) as Record<string, unknown>
    const item = { type, props: { ...saved, id: 'x' } }
    const answer = await component.resolveData?.(
      item as never,
      {
        changed: {},
        lastData: null,
        metadata: {},
        trigger: 'load',
        parent: null,
        root: {},
        fields: {},
      } as never,
    )
    expect(compared(type, { ...saved, ...answer?.props })).toBe(compared(type, saved))
  })

  it('keeps a rating typed by hand, which is an edit', () => {
    const fixed = { source: 'fixed', rating: 4.8, count: 12 }
    expect(compared('KitRating', fixed)).not.toBe(compared('KitRating', { ...fixed, rating: 4.9 }))
    const store = { ...fixed, source: 'store' }
    expect(compared('KitRating', store)).toBe(compared('KitRating', { ...store, rating: 1 }))
  })
})
