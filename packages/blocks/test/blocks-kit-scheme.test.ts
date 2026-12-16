import { describe, expect, it } from 'vitest'
import { SCHEME_BRIDGE, schemeBox, schemeField } from '../src/components/blocks-kit/scheme'

describe('a Blocks section colour scheme', () => {
  it('wears the scheme class and re-reads the Blocks colours on its own box', () => {
    const box = schemeBox('scheme-2')
    expect(box.className).toBe('color-scheme-2')
    expect(box.style).toMatchObject({ '--background': 'var(--color-bg)' })
  })

  it('is nothing for the page colours or a bad id', () => {
    expect(schemeBox('')).toEqual({ className: '', style: {} })
    expect(schemeBox('x;}body{')).toEqual({ className: '', style: {} })
    expect(schemeBox(undefined)).toEqual({ className: '', style: {} })
  })

  it('offers the page colours, then the five schemes', () => {
    const field = schemeField()
    expect(field.options.map((o) => o.value)).toEqual([
      '',
      'scheme-1',
      'scheme-2',
      'scheme-3',
      'scheme-4',
      'scheme-5',
    ])
    expect(Object.keys(SCHEME_BRIDGE)).toHaveLength(11)
  })
})

describe('the scheme bridge', () => {
  it('matches the core one (`SCHEME_BRIDGE_VARS`)', async () => {
    const core = await import('../../core/src/theme/blocks-tokens')
    expect(SCHEME_BRIDGE).toEqual(core.SCHEME_BRIDGE_VARS)
  })
})
