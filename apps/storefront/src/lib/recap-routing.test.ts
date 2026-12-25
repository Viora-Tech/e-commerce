import { describe, expect, it } from 'vitest'
import { isRecapPath, recapInternalPath, withoutRecapToken } from './recap-routing'
import { routeForStore } from './routing'

const TOKEN = `0190a000-0000-7000-8000-0000000000aa.2026.1801526400000.${'a'.repeat(43)}`
const STORE = 'store-1'

describe('recap routing', () => {
  it('rewrites a recap link and its card to the internal segment', () => {
    expect(recapInternalPath(STORE, `/recap/${TOKEN}`)).toBe(`/-r/${STORE}/${TOKEN}`)
    expect(recapInternalPath(STORE, `/recap/${TOKEN}/card`)).toBe(`/-r/${STORE}/${TOKEN}/card`)
    expect(routeForStore(STORE, `/recap/${TOKEN}`)).toEqual({
      kind: 'rewrite',
      path: `/-r/${STORE}/${TOKEN}`,
    })
  })

  it('leaves the store’s own /recap pages alone', () => {
    expect(isRecapPath('/recap/my-blog-post')).toBe(false)
    expect(recapInternalPath(STORE, '/recap')).toBeNull()
  })

  it('refuses the internal segment from outside', () => {
    expect(routeForStore(STORE, `/-r/${STORE}/${TOKEN}`)).toEqual({ kind: 'forbidden' })
  })

  it('keeps tokens out of logs', () => {
    expect(withoutRecapToken(`/recap/${TOKEN}/card`)).toBe('/recap/…/card')
  })
})
