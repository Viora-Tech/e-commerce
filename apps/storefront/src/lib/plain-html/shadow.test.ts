import { describe, expect, it } from 'vitest'
import { compareShadow, firstDifference, shadowNormal, shadowRate, shadowSampled } from './shadow'

describe('shadowRate', () => {
  it('is off unless a positive share is set', () => {
    expect(shadowRate(undefined)).toBe(0)
    expect(shadowRate('')).toBe(0)
    expect(shadowRate('0')).toBe(0)
    expect(shadowRate('-1')).toBe(0)
    expect(shadowRate('yes')).toBe(0)
    expect(shadowRate(' 0.05 ')).toBe(0.05)
    expect(shadowRate('7')).toBe(1)
  })

  it('samples below the share only', () => {
    expect(shadowSampled(0, 0)).toBe(false)
    expect(shadowSampled(0.1, 0.05)).toBe(true)
    expect(shadowSampled(0.1, 0.1)).toBe(false)
  })
})

describe('shadowNormal / firstDifference', () => {
  it('ignores nonces and millisecond stamps', () => {
    const a = '<script nonce="abc">x(1700000000000)</script>'
    const b = '<script nonce="zzz">x(1700000009999)</script>'
    expect(shadowNormal(a)).toBe(shadowNormal(b))
  })

  it('finds the first differing character with some of each side', () => {
    expect(firstDifference('same', 'same')).toBeNull()
    const d = firstDifference('<p>hello world</p>', '<p>hello there</p>')
    expect(d?.at).toBe(9)
    expect(d?.next).toContain('world')
    expect(d?.rust).toContain('there')
  })
})

describe('compareShadow', () => {
  const page = '<html nonce="a">1</html>'
  it('equal and diff when both drew it', () => {
    expect(
      compareShadow({ html: page }, { status: 200, skip: null, html: page.replace('"a"', '"b"') }),
    ).toEqual({ outcome: 'equal' })
    expect(
      compareShadow({ html: page }, { status: 200, skip: null, html: '<html>2</html>' }).outcome,
    ).toBe('diff')
  })

  it('compares skip reasons when either hands the page back', () => {
    expect(
      compareShadow({ skip: 'own-section' }, { status: 404, skip: 'own-section', html: '' }),
    ).toEqual({
      outcome: 'skip-same',
      nextSkip: 'own-section',
      rustSkip: 'own-section',
    })
    expect(
      compareShadow({ skip: 'app-embed' }, { status: 404, skip: 'own-section', html: '' }).outcome,
    ).toBe('skip-differs')
    expect(
      compareShadow({ html: page }, { status: 404, skip: 'experiments', html: '' }).outcome,
    ).toBe('rust-skipped')
    expect(
      compareShadow({ skip: 'app-embed' }, { status: 200, skip: null, html: page }).outcome,
    ).toBe('rust-drew')
  })

  it('reports errors and odd statuses', () => {
    expect(compareShadow({ html: page }, { error: 'timeout' })).toEqual({
      outcome: 'error',
      error: 'timeout',
    })
    expect(compareShadow({ html: page }, { status: 500, skip: null, html: 'boom' }).outcome).toBe(
      'rust-status',
    )
  })
})
